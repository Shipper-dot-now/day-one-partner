import { type AdjustmentProblem, adjustmentProblem } from "@dop/core";
import {
  type Commission,
  type CommissionAdjustment,
  commissionAdjustments,
  commissions,
  type Database,
  type Executor,
  ledgerEntries,
  lockWorkspaceMoney,
} from "@dop/db";
import {
  emitCommissionEvent,
  type JobQueue,
  queueUsageRecount,
  transactionDb,
} from "@dop/queue";
import { and, eq, sql } from "drizzle-orm";

export type AdjustInput = {
  workspaceId: string;
  commissionId: string;
  livemode: boolean;
  /** The request's own id: a retry with it finds the first answer. */
  id: string;
  /** The signed change, in the commission's minor units. */
  amount: bigint;
  currency: string;
  reason: string;
  userId: string;
};

export type AdjustResult =
  | { ok: true; adjustment: CommissionAdjustment }
  | {
      ok: false;
      reason:
        | "not_found"
        | "superseded"
        | "currency_mismatch"
        | "id_conflict"
        | AdjustmentProblem;
    };

/** A retry carries exactly what the first request did. */
function sameRequest(row: CommissionAdjustment, input: AdjustInput): boolean {
  return (
    row.workspaceId === input.workspaceId &&
    row.commissionId === input.commissionId &&
    row.amount === input.amount &&
    row.currency === input.currency &&
    row.reason === input.reason
  );
}

async function balanceOf(tx: Executor, commissionId: string) {
  const [left] = await tx
    .select({
      superseded: sql<boolean>`bool_or(${ledgerEntries.kind}='superseded')`,
      net: sql<string>`coalesce(sum(${ledgerEntries.amount}), 0)`,
    })
    .from(ledgerEntries)
    .where(eq(ledgerEntries.commissionId, commissionId));
  return { superseded: left?.superseded, net: BigInt(left?.net ?? "0") };
}

/** The commission to adjust, locked, if the change is allowed. */
async function checkCommission(
  tx: Executor,
  input: AdjustInput,
): Promise<
  { ok: true; commission: Commission } | Extract<AdjustResult, { ok: false }>
> {
  const [commission] = await tx
    .select()
    .from(commissions)
    .where(
      and(
        eq(commissions.id, input.commissionId),
        eq(commissions.workspaceId, input.workspaceId),
        eq(commissions.livemode, input.livemode),
      ),
    )
    .for("update");
  if (!commission) return { ok: false, reason: "not_found" };
  if (commission.currency !== input.currency)
    return { ok: false, reason: "currency_mismatch" };
  const balance = await balanceOf(tx, commission.id);
  if (commission.reassignedAt || balance.superseded)
    return { ok: false, reason: "superseded" };
  const problem = adjustmentProblem({
    review: commission.review,
    net: balance.net,
    change: input.amount,
  });
  return problem ? { ok: false, reason: problem } : { ok: true, commission };
}

/**
 * Changes a commission by hand, up or down, with a reason: a new
 * `adjustment` ledger entry tied to the commission, so it is pending,
 * held or due exactly as the commission is, and nothing already recorded
 * changes. What's left of the commission can't go below zero, and a
 * rejected one can't be adjusted. Replaying the same id returns the first
 * adjustment rather than adding a second.
 */
export function adjustCommission(
  { db, boss }: { db: Database; boss: JobQueue },
  input: AdjustInput,
): Promise<AdjustResult> {
  return db.transaction(async (tx) => {
    // Reads what's left of the commission and adds to it, so it must not
    // interleave with a refund, review or payout changing the same money.
    await lockWorkspaceMoney(tx, input.workspaceId);
    const [existing] = await tx
      .select()
      .from(commissionAdjustments)
      .where(eq(commissionAdjustments.id, input.id));
    if (existing) {
      return sameRequest(existing, input)
        ? { ok: true, adjustment: existing }
        : { ok: false, reason: "id_conflict" };
    }
    const checked = await checkCommission(tx, input);
    if (!checked.ok) return checked;
    const { commission } = checked;
    const [entry] = await tx
      .insert(ledgerEntries)
      .values({
        workspaceId: commission.workspaceId,
        livemode: commission.livemode,
        affiliateId: commission.affiliateId,
        commissionId: commission.id,
        kind: "adjustment",
        amount: input.amount,
        currency: commission.currency,
        idempotencyKey: `adjustment:${input.id}`,
      })
      .onConflictDoNothing()
      .returning({ id: ledgerEntries.id });
    if (!entry) return { ok: false, reason: "id_conflict" };
    const [adjustment] = await tx
      .insert(commissionAdjustments)
      .values({
        id: input.id,
        workspaceId: commission.workspaceId,
        commissionId: commission.id,
        ledgerEntryId: entry.id,
        amount: input.amount,
        currency: commission.currency,
        reason: input.reason,
        createdByUserId: input.userId,
      })
      .returning();
    if (!adjustment) throw new Error("The adjustment wasn't recorded");
    // What a commission is worth can change the workspace's usage.
    await queueUsageRecount(boss, input.workspaceId, { db: transactionDb(tx) });
    await emitCommissionEvent(
      tx,
      { type: "commission.updated", change: "adjusted", commission },
      boss,
    );
    return { ok: true, adjustment };
  });
}
