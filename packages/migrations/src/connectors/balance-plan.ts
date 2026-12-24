import {
  type Executor,
  type MigrationConnector,
  migrationConnectorRecords,
} from "@dop/db";
import { and, eq, type SQL, sql } from "drizzle-orm";
import type { ImportBalance } from "../json.ts";
import { membershipId } from "./context.ts";

const MAX_LEDGER_AMOUNT = 9223372036854775807n;

/** One referrer at the source: one promoter in one program. */
export type Referrer = { programKey: string; promoter: string };

/** A referrer's opening balances, or why they can't be imported. */
export type PlannedBalances = Referrer &
  ({ balances: ImportBalance[] } | { conflict: string });

export const referrerKey = (referrer: Referrer) =>
  JSON.stringify([referrer.programKey, referrer.promoter]);

/** The ID each of a referrer's opening balances starts with. */
export const balancePrefix = (referrer: Referrer) =>
  `connector:${referrer.programKey}:${referrer.promoter}`;

const data = migrationConnectorRecords.data;
export const readableMoney = sql`coalesce(${data}->>'amount', '') ~ '^-?[0-9]+$' and coalesce(${data}->>'currency', '') ~ '^[A-Z]{3}$'`;

/** Before a cutover is chosen the preview includes the whole snapshot. */
export function balanceEvidence(cutover: Date | null) {
  return and(
    readableMoney,
    cutover
      ? sql`coalesce(${data}->>'createdAt', ${data}->>'paidAt')::timestamptz <= ${cutover.toISOString()}`
      : undefined,
  );
}

export function owedBy(cutover: Date | null) {
  return and(
    balanceEvidence(cutover),
    sql`${data}->>'status' in ('payable','held')`,
  );
}

const promoterOf = sql<string>`${data}->>'promoterId'`;

const EXCESS_CLAWBACK =
  "This referrer's clawbacks exceed their unpaid commissions. Reconcile it before importing their balance.";

export function pendingAt(cutover: Date) {
  return sql`(${data}->>'status' = 'payable' and ${data}->>'amount' ~ '^[0-9]+$' and (${data}->>'amount')::numeric > 0 and (${data}->>'dueAt')::timestamptz > ${cutover.toISOString()})`;
}

// Posting blocks the entire referrer when one part would be negative.
// Flag that before approval so a deficit cannot reduce anyone else's total.
export async function flagExcessClawbacks(
  tx: Executor,
  item: MigrationConnector,
) {
  const records = migrationConnectorRecords;
  const owed = and(
    eq(records.connectorId, item.id),
    eq(records.workspaceId, item.workspaceId),
    eq(records.kind, "commission"),
    owedBy(item.cutoverAt),
  );
  const pending = pendingAt(item.cutoverAt ?? new Date());
  const excess = tx
    .select({ program: records.programKey, promoter: promoterOf })
    .from(records)
    .where(and(owed, sql`not coalesce(${pending}, false)`))
    .groupBy(
      records.programKey,
      promoterOf,
      sql`${data}->>'currency'`,
      sql`${data}->>'status'`,
    )
    .having(sql`sum((${data}->>'amount')::numeric) < 0`);
  await tx
    .update(records)
    .set({
      data: sql`jsonb_set(${data}, '{status}', '"unknown"'::jsonb)`,
      issues: sql`array_append(${records.issues}, ${EXCESS_CLAWBACK})`,
    })
    .where(
      and(owed, sql`(${records.programKey}, ${promoterOf}) in (${excess})`),
    );
}

/**
 * Each referrer's opening balances under the import's rules, from the
 * dated commission records `where` picks: per currency, what's owed now
 * and what's held for review, plus each commission the source hadn't made
 * due yet, pending until its own date. Clawbacks net against what's owed.
 */
export async function planBalances(
  tx: Executor,
  input: { where: SQL | undefined; cutoverAt: Date },
): Promise<Map<string, PlannedBalances>> {
  const notYetDue = pendingAt(input.cutoverAt);
  const owed = and(input.where, owedBy(input.cutoverAt));
  const records = migrationConnectorRecords;
  const totals = await tx
    .select({
      programKey: records.programKey,
      promoter: promoterOf,
      status: sql<"payable" | "held">`${data}->>'status'`,
      currency: sql<string>`${data}->>'currency'`,
      amount: sql<string>`sum((${data}->>'amount')::numeric)`,
    })
    .from(records)
    .where(and(owed, sql`not coalesce(${notYetDue}, false)`))
    .groupBy(
      records.programKey,
      promoterOf,
      sql`${data}->>'currency'`,
      sql`${data}->>'status'`,
    )
    .orderBy(sql`${data}->>'currency'`, sql`${data}->>'status'`);
  const pending = await tx
    .select({
      programKey: records.programKey,
      promoter: promoterOf,
      id: records.externalId,
      currency: sql<string>`${data}->>'currency'`,
      amount: sql<string>`${data}->>'amount'`,
      dueAt: sql<string>`${data}->>'dueAt'`,
    })
    .from(records)
    .where(and(owed, notYetDue))
    .orderBy(records.externalId);
  const plans = new Map<string, PlannedBalances>();
  const add = (referrer: Referrer, balance: ImportBalance | string) => {
    const key = referrerKey(referrer);
    const plan = plans.get(key) ?? { ...referrer, balances: [] };
    if ("conflict" in plan) return;
    plans.set(
      key,
      typeof balance === "string"
        ? { ...referrer, conflict: balance }
        : { ...plan, balances: [...plan.balances, balance] },
    );
  };
  for (const total of totals) {
    const problem = totalProblem(BigInt(total.amount));
    if (problem) add(total, problem);
    else if (BigInt(total.amount) > 0n)
      add(total, {
        id: `${balancePrefix(total)}:${total.currency}:${total.status}`,
        ...(total.status === "held" ? { held: true } : {}),
        promoterId: membershipId(total.programKey, total.promoter),
        amount: total.amount,
        currency: total.currency,
      });
  }
  for (const commission of pending)
    add(commission, {
      id: `${balancePrefix(commission)}:${commission.currency}:due:${commission.id}`,
      promoterId: membershipId(commission.programKey, commission.promoter),
      amount: commission.amount,
      currency: commission.currency,
      dueAt: new Date(commission.dueAt).toISOString(),
    });
  return plans;
}

function totalProblem(amount: bigint): string | null {
  if (amount > MAX_LEDGER_AMOUNT)
    return "This opening balance exceeds the supported ledger amount. Reconcile it before importing.";
  // More taken back than owed isn't a balance this can open.
  if (amount < 0n) return EXCESS_CLAWBACK;
  return null;
}
