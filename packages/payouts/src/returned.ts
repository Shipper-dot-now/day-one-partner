import {
  type Database,
  ledgerEntries,
  lockWorkspaceMoney,
  payouts,
} from "@dop/db";
import { emitPayoutEvent, type JobQueue } from "@dop/queue";
import { and, eq } from "drizzle-orm";

export type ReturnResult =
  | { ok: true }
  | { ok: false; reason: "not_found" | "not_paid" | "provider_settles" };

/**
 * Records that a paid payout came back: PayPal returned an unclaimed
 * payment, or Wise rejected one. The payout entry stays in the ledger and a
 * new entry adds its amount back, so the promoter is owed it again and the
 * next batch includes them. Recorded once, whatever the retries.
 */
export function returnPayout(
  db: Database,
  deps: { boss: JobQueue },
  input: {
    workspaceId: string;
    livemode: boolean;
    payoutId: string;
    now: Date;
    /** Set when the payout provider reported it returned. */
    byProvider?: boolean;
  },
): Promise<ReturnResult> {
  return db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, input.workspaceId);
    const where = and(
      eq(payouts.id, input.payoutId),
      eq(payouts.workspaceId, input.workspaceId),
      eq(payouts.livemode, input.livemode),
    );
    const [payout] = await tx.select().from(payouts).where(where);
    if (!payout) return { ok: false, reason: "not_found" };
    if (payout.status !== "paid") return { ok: false, reason: "not_paid" };
    // A payout sent through PayPal can still be claimed after the company
    // gives up on it; only PayPal's own "returned" settles that.
    if (payout.sentVia && !input.byProvider)
      return { ok: false, reason: "provider_settles" };

    await tx
      .update(payouts)
      .set({ status: "returned", returnedAt: input.now })
      .where(where);
    await tx
      .insert(ledgerEntries)
      .values({
        workspaceId: payout.workspaceId,
        livemode: payout.livemode,
        affiliateId: payout.affiliateId,
        payoutId: payout.id,
        kind: "payout_returned",
        amount: payout.amount,
        currency: payout.currency,
        idempotencyKey: `payout-returned:${payout.id}`,
      })
      .onConflictDoNothing();
    await emitPayoutEvent(tx, { type: "payout.returned", payout }, deps.boss);
    return { ok: true };
  });
}
