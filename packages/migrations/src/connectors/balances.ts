import {
  type Database,
  lockWorkspaceMoney,
  type MigrationConnector,
  migrationConnectorRecords,
} from "@dop/db";
import type { JobQueue } from "@dop/queue";
import { and, eq, sql } from "drizzle-orm";
import { importBalance } from "../balances.ts";
import { MigrationConflict } from "../records.ts";
import { importContext, membershipId } from "./context.ts";
import { checkAuthority, enqueueConnector, findConnector } from "./store.ts";

const UNRECONCILED =
  "This referrer's unpaid or pending commissions need reconciliation before any opening balance can be imported. They remain preserved here and are not payable in Day One Partner.";

/** Affiliates' balances imported per step, in one transaction. */
const GROUPS_PER_STEP = 25;

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** A commission the source says is owed, as of the cutover, in whole units. */
function owedBy(cutover: string | undefined) {
  const data = migrationConnectorRecords.data;
  return sql`${data}->>'status' in ('payable','held') and ${data}->>'amount' ~ '^-?[0-9]+$' and ${data}->>'currency' ~ '^[A-Z]{3}$' and coalesce(${data}->>'createdAt', ${data}->>'paidAt')::timestamptz <= ${cutover}`;
}

export async function commitConnectorBalances(
  deps: { db: Database; boss: JobQueue },
  item: MigrationConnector,
) {
  await deps.db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, item.workspaceId);
    const current = await findConnector(tx, item);
    if (current.step !== item.step) return;
    await checkAuthority(tx, current);
    for (let n = 0; n < GROUPS_PER_STEP; n++) {
      if (!(await commitNextGroup(tx, item))) {
        await enqueueConnector({ tx, boss: deps.boss }, current, {
          phase: "billing",
          cursor: null,
        });
        return;
      }
    }
    await enqueueConnector({ tx, boss: deps.boss }, current);
  });
}

/**
 * Imports the next referrer's opening balance (one promoter in one
 * program), or holds it back for reconciliation. False once none is left.
 */
async function commitNextGroup(tx: Tx, item: MigrationConnector) {
  const scope = and(
    eq(migrationConnectorRecords.connectorId, item.id),
    eq(migrationConnectorRecords.kind, "commission"),
    eq(migrationConnectorRecords.processed, false),
  );
  const [first] = await tx
    .select()
    .from(migrationConnectorRecords)
    .where(scope)
    .limit(1);
  if (first?.data.kind !== "commission") return false;
  const promoter = first.data.promoterId;
  const group = and(
    scope,
    eq(migrationConnectorRecords.programKey, first.programKey),
    sql`${migrationConnectorRecords.data}->>'promoterId' = ${promoter}`,
  );
  const [unsafe] = await tx
    .select({ id: migrationConnectorRecords.id })
    .from(migrationConnectorRecords)
    .where(
      and(
        group,
        sql`(${migrationConnectorRecords.data}->>'status' = 'unknown' or cardinality(${migrationConnectorRecords.issues}) > 0)`,
      ),
    )
    .limit(1);
  if (unsafe) {
    // Keeps each commission's own reason (why it needs reconciling).
    await tx
      .update(migrationConnectorRecords)
      .set({
        processed: true,
        issues: sql`array_append(array_remove(${migrationConnectorRecords.issues}, ${UNRECONCILED}), ${UNRECONCILED})`,
      })
      .where(group);
  } else
    await importGroup({
      tx,
      item,
      group,
      promoter,
      programKey: first.programKey,
    });
  return true;
}

async function importGroup(input: {
  tx: Tx;
  item: MigrationConnector;
  group: ReturnType<typeof and>;
  promoter: string;
  programKey: string;
}) {
  const { tx, item, group } = input;
  const cutover = item.cutoverAt?.toISOString();
  const data = migrationConnectorRecords.data;
  // Approved at the source but not due there until after the cutover: each
  // comes across pending until its own date instead of owed now. Clawbacks
  // still net against what's owed.
  const notYetDue = sql`(${data}->>'status' = 'payable' and ${data}->>'amount' ~ '^[0-9]+$' and (${data}->>'amount')::numeric > 0 and (${data}->>'dueAt')::timestamptz > ${cutover})`;
  const totals = await tx
    .select({
      status: sql<
        "payable" | "held"
      >`${migrationConnectorRecords.data}->>'status'`,
      currency: sql<string>`${migrationConnectorRecords.data}->>'currency'`,
      amount: sql<string>`sum((${migrationConnectorRecords.data}->>'amount')::numeric)`,
    })
    .from(migrationConnectorRecords)
    .where(and(group, owedBy(cutover), sql`not coalesce(${notYetDue}, false)`))
    .groupBy(sql`${data}->>'currency'`, sql`${data}->>'status'`);
  const pending = await tx
    .select({
      id: migrationConnectorRecords.externalId,
      currency: sql<string>`${data}->>'currency'`,
      amount: sql<string>`${data}->>'amount'`,
      dueAt: sql<string>`${data}->>'dueAt'`,
    })
    .from(migrationConnectorRecords)
    .where(and(group, owedBy(cutover), notYetDue));
  try {
    await tx.transaction(async (savepoint) => {
      const ctx = await importContext(savepoint, item, input.programKey);
      const balance = {
        promoterId: membershipId(input.programKey, input.promoter),
        prefix: `connector:${input.programKey}:${input.promoter}`,
      };
      for (const total of totals) await importTotal(ctx, balance, total);
      for (const commission of pending)
        await importBalance(ctx, {
          id: `${balance.prefix}:${commission.currency}:due:${commission.id}`,
          promoterId: balance.promoterId,
          amount: commission.amount,
          currency: commission.currency,
          dueAt: new Date(commission.dueAt).toISOString(),
        });
    });
    await tx
      .update(migrationConnectorRecords)
      .set({ processed: true })
      .where(group);
  } catch (error) {
    if (!(error instanceof MigrationConflict)) throw error;
    await tx
      .update(migrationConnectorRecords)
      .set({ processed: true, issues: [error.message] })
      .where(group);
  }
}

/** One currency's owed-now (or held) total as an opening balance. */
async function importTotal(
  ctx: Awaited<ReturnType<typeof importContext>>,
  balance: { promoterId: string; prefix: string },
  total: { status: "payable" | "held"; currency: string; amount: string },
) {
  if (BigInt(total.amount) > 9223372036854775807n)
    throw new MigrationConflict(
      "This opening balance exceeds the supported ledger amount. Reconcile it before importing.",
    );
  // Clawbacks (negative commissions) net against what's owed; more taken
  // back than owed isn't a balance this can open.
  if (BigInt(total.amount) < 0n)
    throw new MigrationConflict(
      "This referrer's clawbacks exceed their unpaid commissions. Reconcile it before importing their balance.",
    );
  if (BigInt(total.amount) > 0n)
    await importBalance(ctx, {
      id: `${balance.prefix}:${total.currency}:${total.status}`,
      ...(total.status === "held" ? { held: true } : {}),
      promoterId: balance.promoterId,
      amount: total.amount,
      currency: total.currency,
    });
}
