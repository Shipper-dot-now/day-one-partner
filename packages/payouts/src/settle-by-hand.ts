import { type Database, payouts } from "@dop/db";
import { and, eq } from "drizzle-orm";
import type { PayoutEmailDeps } from "./payout-email.ts";
import { cancelPayout, markPayoutsPaid } from "./settle.ts";

export type SettleByHandResult =
  | { ok: true }
  | { ok: false; reason: "not_found" | "not_sending" };

/**
 * The owner's way out for a payout stuck being sent through a provider
 * (its key stopped working, it was reconnected to another account, or the
 * provider keeps refusing it): after checking the provider, they record
 * that it was paid, or that it never went (so it's owed again). Nothing
 * else settles a payout being sent by hand, so a file or a button can't
 * pay it twice.
 */
export async function settleByHand(
  db: Database,
  deps: PayoutEmailDeps,
  input: {
    workspaceId: string;
    livemode: boolean;
    payoutId: string;
    outcome: "paid" | "not_sent";
    userId: string;
    now: Date;
  },
): Promise<SettleByHandResult> {
  const [payout] = await db
    .select()
    .from(payouts)
    .where(
      and(
        eq(payouts.id, input.payoutId),
        eq(payouts.workspaceId, input.workspaceId),
        eq(payouts.livemode, input.livemode),
      ),
    );
  if (!payout) return { ok: false, reason: "not_found" };
  if (payout.status !== "pending" || !payout.sentVia)
    return { ok: false, reason: "not_sending" };
  if (input.outcome === "paid") {
    const paid = await markPayoutsPaid(db, deps, {
      workspaceId: input.workspaceId,
      livemode: input.livemode,
      batchId: payout.batchId,
      payoutIds: [payout.id],
      userId: input.userId,
      now: input.now,
      includeSending: true,
    });
    return paid.ok && paid.paid === 1
      ? { ok: true }
      : { ok: false, reason: "not_sending" };
  }
  const cancelled = await cancelPayout(db, deps, {
    workspaceId: input.workspaceId,
    livemode: input.livemode,
    payoutId: payout.id,
    now: input.now,
    providerError: "Marked as not sent, after checking the provider.",
  });
  return cancelled.ok ? { ok: true } : { ok: false, reason: "not_sending" };
}
