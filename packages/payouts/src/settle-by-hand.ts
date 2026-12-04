import { type Database, type Executor, type Payout, payouts } from "@dop/db";
import { and, eq } from "drizzle-orm";
import { findPayoutAccount } from "./accounts.ts";
import type { PayoutEmailDeps } from "./payout-email.ts";
import { SUBMITTED } from "./request-send.ts";
import { cancelPayout, markPayoutsPaid } from "./settle.ts";

export type SettleByHandResult =
  | { ok: true }
  | { ok: false; reason: "not_found" | "not_sending" | "may_be_sent" };

/**
 * Whether the provider may have a payout and will still settle it itself:
 * it was handed over (SUBMITTED) and the connection it went through is
 * still active. Then the send is retried under the same key and the
 * provider's answer settles it, so "not sent" could pay it twice. Once
 * the provider is disconnected or connected again, only the owner can
 * tell, after checking.
 */
async function mayStillBeSent(tx: Executor, payout: Payout) {
  if (payout.providerStatus !== SUBMITTED || !payout.sentVia) return false;
  const account = await findPayoutAccount(tx, {
    workspaceId: payout.workspaceId,
    provider: payout.sentVia,
    livemode: payout.livemode,
  });
  return (
    account?.status === "active" &&
    payout.sendRequestedAt !== null &&
    account.connectedAt <= payout.sendRequestedAt
  );
}

/**
 * The owner's way out for a payout stuck being sent through a provider
 * (its key stopped working, it was reconnected to another account, or the
 * provider keeps refusing it): after checking the provider, they record
 * that it was paid, or that it never went (so it's owed again). Nothing
 * else settles a payout being sent by hand, so a file or a button can't
 * pay it twice. "Never went" is refused while the provider may still be
 * sending it on its own (`may_be_sent`).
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
    mayStillBeSent,
  });
  if (cancelled.ok) return { ok: true };
  return {
    ok: false,
    reason: cancelled.reason === "being_sent" ? "may_be_sent" : "not_sending",
  };
}
