import {
  type Database,
  ledgerEntries,
  lockWorkspaceMoney,
  migrationPayoutHold,
  payouts,
} from "@dop/db";
import { emitPayoutEvent, type JobQueue } from "@dop/queue";
import { and, eq, inArray } from "drizzle-orm";
import { type PayoutEmailDeps, queuePayoutSentEmails } from "./payout-email.ts";

export type MarkPaidResult =
  | { ok: true; paid: number }
  | { ok: false; reason: "not_found" | "migration_payout_hold" };

/**
 * Records that the company sent the money: each pending payout becomes
 * paid, and a ledger entry takes its amount off the promoter's balance.
 * Payouts already paid or cancelled are left alone, so marking twice is
 * harmless. Each promoter paid is emailed.
 */
export function markPayoutsPaid(
  db: Database,
  deps: PayoutEmailDeps,
  input: {
    workspaceId: string;
    livemode: boolean;
    batchId: string;
    /** Only these payouts of the batch; all of its pending ones if absent. */
    payoutIds?: string[] | undefined;
    userId: string;
    now: Date;
  },
): Promise<MarkPaidResult> {
  return db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, input.workspaceId);
    if (await migrationPayoutHold(tx, input))
      return { ok: false, reason: "migration_payout_hold" };
    const inBatch = and(
      eq(payouts.workspaceId, input.workspaceId),
      eq(payouts.livemode, input.livemode),
      eq(payouts.batchId, input.batchId),
    );
    const [any] = await tx
      .select({ id: payouts.id })
      .from(payouts)
      .where(inBatch)
      .limit(1);
    if (!any) return { ok: false, reason: "not_found" };

    const paid = await tx
      .update(payouts)
      .set({ status: "paid", paidAt: input.now, paidByUserId: input.userId })
      .where(
        and(
          inBatch,
          eq(payouts.status, "pending"),
          input.payoutIds ? inArray(payouts.id, input.payoutIds) : undefined,
        ),
      )
      .returning();
    if (paid.length > 0) {
      await tx
        .insert(ledgerEntries)
        .values(
          paid.map((payout) => ({
            workspaceId: payout.workspaceId,
            livemode: payout.livemode,
            affiliateId: payout.affiliateId,
            payoutId: payout.id,
            kind: "payout" as const,
            amount: -payout.amount,
            currency: payout.currency,
            idempotencyKey: `payout:${payout.id}`,
          })),
        )
        .onConflictDoNothing();
    }
    for (const payout of paid) {
      await emitPayoutEvent(tx, { type: "payout.paid", payout }, deps.boss);
    }
    await queuePayoutSentEmails(tx, deps, {
      workspaceId: input.workspaceId,
      paid,
      now: input.now,
    });
    return { ok: true, paid: paid.length };
  });
}

export type CancelResult =
  | { ok: true }
  | { ok: false; reason: "not_found" | "not_pending" };

/**
 * Drops a payout the company won't send, e.g. one PayPal rejected. Nothing
 * was taken off the balance, so the money is simply payable again.
 */
export function cancelPayout(
  db: Database,
  deps: { boss: JobQueue },
  input: {
    workspaceId: string;
    livemode: boolean;
    payoutId: string;
    now: Date;
  },
): Promise<CancelResult> {
  return db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, input.workspaceId);
    const where = and(
      eq(payouts.id, input.payoutId),
      eq(payouts.workspaceId, input.workspaceId),
      eq(payouts.livemode, input.livemode),
    );
    const [payout] = await tx.select().from(payouts).where(where);
    if (!payout) return { ok: false, reason: "not_found" };
    if (payout.status !== "pending")
      return { ok: false, reason: "not_pending" };
    await tx
      .update(payouts)
      .set({ status: "cancelled", cancelledAt: input.now })
      .where(where);
    await emitPayoutEvent(tx, { type: "payout.cancelled", payout }, deps.boss);
    return { ok: true };
  });
}
