import {
  type Commission,
  commissions,
  type Database,
  type Executor,
  ledgerEntries,
  lockWorkspaceMoney,
  referrals,
} from "@dop/db";
import {
  emitCommissionEvent,
  type JobQueue,
  queueUsageRecount,
  transactionDb,
} from "@dop/queue";
import { and, eq, sql } from "drizzle-orm";

export type ReviewResult =
  | { ok: true }
  | { ok: false; reason: "not_found" | "not_held" };

/**
 * Settles a commission held for review. Approving clears it to follow the
 * normal hold period; rejecting takes back what's left of it with a new
 * ledger entry, so nothing in the ledger is ever edited.
 */
export function reviewCommission(
  { db, boss }: { db: Database; boss: JobQueue },
  input: {
    workspaceId: string;
    commissionId: string;
    decision: "approve" | "reject";
    reviewedByUserId: string;
    now: Date;
  },
): Promise<ReviewResult> {
  return db.transaction(async (tx) => {
    // Rejecting reads what's left of the commission and takes it back, so it
    // must not interleave with a refund or payout changing the same money.
    await lockWorkspaceMoney(tx, input.workspaceId);
    const where = and(
      eq(commissions.id, input.commissionId),
      eq(commissions.workspaceId, input.workspaceId),
    );
    const [commission] = await tx
      .select()
      .from(commissions)
      .where(where)
      .for("update");
    if (!commission) return { ok: false, reason: "not_found" };
    if (
      commission.reassignedAt ||
      commission.review !== "held" ||
      commission.reviewReason === "migration_catchup"
    )
      return { ok: false, reason: "not_held" };

    const [referral] = await tx
      .select({ ready: referrals.importedActivationReady })
      .from(referrals)
      .where(
        and(
          eq(referrals.workspaceId, input.workspaceId),
          eq(referrals.id, commission.referralId),
        ),
      );
    if (referral && !referral.ready) return { ok: false, reason: "not_held" };

    const rejected = input.decision === "reject";
    await tx
      .update(commissions)
      .set({
        review: rejected ? "rejected" : "clear",
        reviewedAt: input.now,
        reviewedByUserId: input.reviewedByUserId,
      })
      .where(where);
    // A rejected sale stops counting towards the workspace's usage.
    await queueUsageRecount(boss, input.workspaceId, { db: transactionDb(tx) });
    if (rejected) await takeBackRest(tx, commission);
    await emitCommissionEvent(
      tx,
      {
        type: "commission.updated",
        change: rejected ? "reviewed_rejected" : "reviewed_approved",
        commission,
      },
      boss,
    );
    return { ok: true };
  });
}

/** Rejecting: a new entry takes back what's left of the commission. */
async function takeBackRest(tx: Executor, commission: Commission) {
  const [left] = await tx
    .select({ net: sql<string>`coalesce(sum(${ledgerEntries.amount}), 0)` })
    .from(ledgerEntries)
    .where(eq(ledgerEntries.commissionId, commission.id));
  const net = BigInt(left?.net ?? "0");
  await tx
    .insert(ledgerEntries)
    .values({
      workspaceId: commission.workspaceId,
      livemode: commission.livemode,
      affiliateId: commission.affiliateId,
      commissionId: commission.id,
      kind: "rejected",
      amount: net > 0n ? -net : 0n,
      currency: commission.currency,
      idempotencyKey: `rejected:${commission.id}`,
    })
    .onConflictDoNothing();
}
