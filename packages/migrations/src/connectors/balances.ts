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
import { planBalances, referrerKey } from "./balance-plan.ts";
import { importContext } from "./context.ts";
import { changedOpenings } from "./defer-balance-changes.ts";
import { checkAuthority, enqueueConnector, findConnector } from "./store.ts";

const UNRECONCILED =
  "This referrer's unpaid or pending commissions need reconciliation before any opening balance can be imported. They remain preserved here and are not payable in Day One Partner.";

/** Affiliates' balances imported per step, in one transaction. */
const GROUPS_PER_STEP = 25;

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

export async function commitConnectorBalances(
  deps: { db: Database; boss: JobQueue },
  item: MigrationConnector,
) {
  await deps.db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, item.workspaceId);
    const current = await findConnector(tx, item);
    if (current.step !== item.step) return;
    await checkAuthority(tx, current);
    // Once the old tool's payouts are confirmed off, what it says is owed
    // no longer decides anything here: a later read imports no balance.
    if (current.sourceStoppedAt) {
      await enqueueConnector({ tx, boss: deps.boss }, current, {
        phase: "billing",
        cursor: null,
      });
      return;
    }
    const defer = await changedOpenings(tx, current);
    for (let n = 0; n < GROUPS_PER_STEP; n++) {
      if (!(await commitNextGroup(tx, item, defer))) {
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
async function commitNextGroup(
  tx: Tx,
  item: MigrationConnector,
  defer: boolean,
) {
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
      defer,
    });
  return true;
}

async function importGroup(input: {
  tx: Tx;
  item: MigrationConnector;
  group: ReturnType<typeof and>;
  promoter: string;
  programKey: string;
  defer: boolean;
}) {
  const { tx, item, group } = input;
  try {
    await tx.transaction(async (savepoint) => {
      if (!item.cutoverAt)
        throw new MigrationConflict("Confirm the cutover before importing.");
      const plans = await planBalances(savepoint, {
        where: group,
        cutoverAt: item.cutoverAt,
      });
      const plan = plans.get(referrerKey(input));
      if (plan && "conflict" in plan)
        throw new MigrationConflict(plan.conflict);
      const ctx = await importContext(savepoint, item, input.programKey);
      // Validate every group as usual. When a previous opening changed,
      // only the approved comparison may post either side of a move.
      if (input.defer) return;
      for (const balance of plan?.balances ?? [])
        await importBalance(ctx, balance);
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
