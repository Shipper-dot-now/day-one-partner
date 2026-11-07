import {
  type Executor,
  type MigrationConnector,
  migrationConnectorRecords as records,
} from "@dop/db";
import { and, eq, sql } from "drizzle-orm";
import type { ImportBalance } from "../json.ts";
import { MigrationConflict } from "../records.ts";
import {
  type PlannedBalances,
  planBalances,
  type Referrer,
  referrerKey,
} from "./balance-plan.ts";
import {
  type CurrentBalance,
  type CurrentReferrer,
  currentBalances,
  paidOut,
} from "./balance-update-current.ts";
import { membershipId } from "./context.ts";
import { dateFirstpromoterCommissions } from "./firstpromoter-due.ts";
import { dateRewardfulCommissions } from "./rewardful-due.ts";

/** One referrer whose balances change: what's reversed, what's written. */
export type BalanceChange = Referrer & {
  affiliateId: string;
  current: CurrentBalance[];
  planned: ImportBalance[];
};

export type BalanceSkip = {
  referrer: string;
  affiliateId: string | null;
  reason: "released" | "reversed" | "paid_out" | "conflict";
  message: string;
};

const MESSAGES = {
  released: "A held balance was already released by hand.",
  reversed: "A balance was already reversed by hand.",
  paid_out: "Already paid out since the switch.",
};

/** An import whose balances came across: switched, past that phase. */
export function checkBalancesImported(item: MigrationConnector) {
  if (
    !item.cutoverAt ||
    !["billing", "activate", "finish"].includes(item.phase)
  )
    throw new MigrationConflict(
      "Balances can be updated once the import has brought them across.",
    );
  return item.cutoverAt;
}

/**
 * Works out, with the import's current rules, each imported referrer's
 * opening balances, and which differ from what's recorded. Dates the
 * source's commissions again first, so call it in a transaction that is
 * rolled back unless the update is applied.
 */
export async function planBalanceUpdate(
  tx: Executor,
  item: MigrationConnector,
): Promise<{ changes: BalanceChange[]; skipped: BalanceSkip[] }> {
  const cutoverAt = checkBalancesImported(item);
  if (item.source === "firstpromoter")
    await dateFirstpromoterCommissions(tx, item);
  if (item.source === "rewardful") await dateRewardfulCommissions(tx, item);
  const referrers = await importedReferrers(tx, item);
  const plans = await planBalances(tx, {
    where: and(
      eq(records.connectorId, item.id),
      eq(records.kind, "commission"),
    ),
    cutoverAt,
  });
  const current = await currentBalances(tx, item, referrers);
  const paid = await paidOut(tx, item);
  const changes: BalanceChange[] = [];
  const skipped: BalanceSkip[] = [];
  for (const referrer of referrers) {
    const key = referrerKey(referrer);
    const outcome = decide({
      referrer,
      plan: plans.get(key),
      current: current.get(key),
      paid,
    });
    if (outcome && "reason" in outcome) skipped.push(outcome);
    else if (outcome) changes.push(outcome);
  }
  return { changes, skipped };
}

/** Referrers whose balances the import brought across without issues. */
async function importedReferrers(tx: Executor, item: MigrationConnector) {
  const promoterOf = sql<string>`${records.data}->>'promoterId'`;
  const rows = await tx
    .select({
      programKey: records.programKey,
      promoter: promoterOf,
      issues: sql<boolean>`bool_or(cardinality(${records.issues}) > 0 or not ${records.processed})`,
    })
    .from(records)
    .where(
      and(eq(records.connectorId, item.id), eq(records.kind, "commission")),
    )
    .groupBy(records.programKey, promoterOf)
    .orderBy(records.programKey, promoterOf);
  return rows
    .filter((row) => !row.issues && row.promoter)
    .map(({ programKey, promoter }) => ({ programKey, promoter }));
}

function decide(input: {
  referrer: Referrer;
  plan: PlannedBalances | undefined;
  current: CurrentReferrer | undefined;
  paid: Set<string>;
}): BalanceChange | BalanceSkip | null {
  const { referrer, current } = input;
  const affiliateId = current?.affiliateId ?? null;
  const skip = (reason: BalanceSkip["reason"], message: string) => ({
    referrer: membershipId(referrer.programKey, referrer.promoter),
    affiliateId,
    reason,
    message,
  });
  const planned =
    input.plan && "balances" in input.plan ? input.plan.balances : [];
  const before = current?.balances ?? [];
  if (input.plan && "conflict" in input.plan)
    return skip("conflict", input.plan.conflict);
  if (sameBalances(before, planned)) return null;
  if (!affiliateId)
    return skip("conflict", "This referrer's affiliate wasn't imported.");
  if (current?.touched) return skip(current.touched, MESSAGES[current.touched]);
  const currencies = new Set([
    ...before.map((b) => b.entry.currency),
    ...planned.map((p) => p.currency),
  ]);
  if ([...currencies].some((c) => input.paid.has(`${affiliateId}:${c}`)))
    return skip("paid_out", MESSAGES.paid_out);
  return { ...referrer, affiliateId, current: before, planned };
}

/** Amounts by currency and part (owed, held, pending until a date). */
export function partsOf(
  balances: {
    currency: string;
    held: boolean;
    dueAt: string | null;
    amount: bigint;
  }[],
) {
  const parts = new Map<string, bigint>();
  for (const b of balances) {
    const key = JSON.stringify([b.currency, b.held, b.dueAt]);
    parts.set(key, (parts.get(key) ?? 0n) + b.amount);
  }
  return new Map([...parts].filter(([, amount]) => amount !== 0n));
}

export const currentParts = (balances: CurrentBalance[]) =>
  balances.map(({ entry }) => ({
    currency: entry.currency,
    held: entry.openingBalanceHeld,
    dueAt: entry.openingBalanceDueAt?.toISOString() ?? null,
    amount: entry.amount,
  }));

export const plannedParts = (balances: ImportBalance[]) =>
  balances.map((b) => ({
    currency: b.currency,
    held: b.held ?? false,
    dueAt: b.dueAt ? new Date(b.dueAt).toISOString() : null,
    amount: BigInt(b.amount),
  }));

function sameBalances(current: CurrentBalance[], planned: ImportBalance[]) {
  const a = partsOf(currentParts(current));
  const b = partsOf(plannedParts(planned));
  return a.size === b.size && [...a].every(([key, n]) => b.get(key) === n);
}
