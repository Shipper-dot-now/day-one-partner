import {
  type Database,
  type Executor,
  ledgerEntries,
  lockWorkspaceMoney,
  migrationPayoutHold,
  type Payout,
  payoutGroups,
  payouts,
} from "@dop/db";
import { emitPayoutEvent, type JobQueue } from "@dop/queue";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { type PayoutEmailDeps, queuePayoutSentEmails } from "./payout-email.ts";

export type MarkPaidResult =
  | { ok: true; paid: number }
  | { ok: false; reason: "not_found" | "migration_payout_hold" };

/**
 * Records that the money was sent (by the company, or confirmed by the
 * payout provider it was sent through): each pending payout becomes
 * paid, and a ledger entry takes its amount off the promoter's balance.
 * Payouts already paid or cancelled are left alone, so marking twice is
 * harmless, as are managed payouts: only the payout service pays and
 * settles those, so a person can't record one paid. Each promoter paid is
 * emailed.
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
    /** Null when the payout provider confirmed the payment itself. */
    userId: string | null;
    now: Date;
    /**
     * Settles payouts being sent through a provider too: only for the
     * owner's "settle by hand", after checking the provider.
     */
    includeSending?: boolean;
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
          // Only the provider settles what's being sent through it.
          input.userId === null || input.includeSending
            ? undefined
            : isNull(payouts.sendRequestedAt),
          input.userId === null ? undefined : ne(payouts.method, "managed"),
        ),
      )
      .returning();
    for (const group of payoutGroups(paid)) {
      await tx
        .insert(ledgerEntries)
        .values(
          group.map((payout) => ({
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
  | { ok: false; reason: "not_found" | "not_pending" | "being_sent" };

/**
 * Drops a payout the company won't send, e.g. one PayPal rejected, or one
 * the payout provider failed (with `providerError`). Nothing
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
    /** Set when the payout provider failed it: why, for the company. */
    providerError?: string;
    /**
     * Asked under the money lock, so a send can't start in between: true
     * keeps a payout the provider may still be paying (being_sent).
     */
    mayStillBeSent?: (tx: Executor, payout: Payout) => Promise<boolean>;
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
    // Money on its way through PayPal or Wise is settled by their answer.
    if (payout.sendRequestedAt && input.providerError === undefined)
      return { ok: false, reason: "being_sent" };
    if (await input.mayStillBeSent?.(tx, payout))
      return { ok: false, reason: "being_sent" };
    await tx
      .update(payouts)
      .set({
        status: "cancelled",
        cancelledAt: input.now,
        ...(input.providerError === undefined
          ? {}
          : { providerError: input.providerError }),
      })
      .where(where);
    await emitPayoutEvent(tx, { type: "payout.cancelled", payout }, deps.boss);
    return { ok: true };
  });
}
