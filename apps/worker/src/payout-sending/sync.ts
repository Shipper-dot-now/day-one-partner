import { type Payout, payouts } from "@dop/db";
import {
  cancelPayout,
  findPayoutAccount,
  markPayoutsPaid,
  type PayoutProvider,
  queuePayoutSend,
  RESEND_WINDOW_MS,
  returnPayout,
  revokePayoutAccount,
  SUBMITTED,
} from "@dop/payouts";
import { type PaymentStatus, ProviderAuthError } from "@dop/providers";
import { and, asc, eq, gt, isNotNull, isNull, lt, ne, or } from "drizzle-orm";
import { type PayoutSendingDeps, PROVIDER_NAMES, senderFor } from "./sender.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
/** PayPal returns unclaimed money after 30 days; watch a little longer. */
const WATCH_PAID_MS = 40 * DAY_MS;
const PER_RUN = 500;

/**
 * Sent payouts the provider hasn't settled for good yet: pending ones
 * first, so a backlog of paid ones being watched never delays them.
 */
async function unsettled(deps: PayoutSendingDeps, now: Date) {
  const sent = and(
    eq(payouts.livemode, deps.livemode),
    isNotNull(payouts.sentVia),
    isNotNull(payouts.sentAt),
  );
  const pending = await deps.db
    .select()
    .from(payouts)
    .where(and(sent, eq(payouts.status, "pending")))
    .orderBy(asc(payouts.sentAt))
    .limit(PER_RUN);
  // Paid ones can still come back (unclaimed, refunded, reversed).
  const paid = await deps.db
    .select()
    .from(payouts)
    .where(
      and(
        sent,
        eq(payouts.status, "paid"),
        gt(payouts.sentAt, new Date(now.getTime() - WATCH_PAID_MS)),
      ),
    )
    .orderBy(asc(payouts.sentAt))
    .limit(PER_RUN);
  return [...pending, ...paid];
}

/**
 * Applies one payment's status: money that left is recorded paid (the
 * promoter is emailed), money that never left is cancelled so it's
 * payable again, and money that came back is owed again. Each goes
 * through the same code as the company's own buttons, so a repeat does
 * nothing.
 */
async function apply(
  deps: PayoutSendingDeps,
  input: { payout: Payout; status: PaymentStatus; now: Date },
) {
  const { payout, status, now } = input;
  await deps.db
    .update(payouts)
    .set({
      providerStatus: status.providerStatus,
      // Why it's still waiting, when the provider says, cleared once it's
      // paid. A failed or returned one gets its reason below.
      ...(status.outcome === "pending" && { providerError: status.reason }),
      ...(status.outcome === "paid" && { providerError: null }),
      ...(status.providerItemId
        ? { providerItemId: status.providerItemId }
        : {}),
    })
    .where(eq(payouts.id, payout.id));
  const scope = {
    workspaceId: payout.workspaceId,
    livemode: payout.livemode,
    now,
  };
  const reason = status.reason ?? "The payout provider didn't send it.";
  if (payout.status === "pending" && status.outcome === "paid") {
    await markPayoutsPaid(deps.db, deps, {
      ...scope,
      batchId: payout.batchId,
      payoutIds: [payout.id],
      userId: null,
    });
  } else if (
    payout.status === "pending" &&
    (status.outcome === "failed" || status.outcome === "returned")
  ) {
    await cancelPayout(deps.db, deps, {
      ...scope,
      payoutId: payout.id,
      providerError: reason,
    });
  } else if (payout.status === "paid" && status.outcome === "returned") {
    await returnPayout(deps.db, deps, {
      ...scope,
      payoutId: payout.id,
      byProvider: true,
    });
    await deps.db
      .update(payouts)
      .set({ providerError: reason })
      .where(eq(payouts.id, payout.id));
  }
}

/** One workspace's payouts through one provider. */
async function syncGroup(
  deps: PayoutSendingDeps,
  input: { group: Payout[]; provider: PayoutProvider; now: Date },
) {
  const first = input.group[0];
  if (!first) return 0;
  const account = await findPayoutAccount(deps.db, {
    workspaceId: first.workspaceId,
    provider: input.provider,
    livemode: first.livemode,
  });
  const sender = account && senderFor(deps, account);
  if (!account || !sender) return 0;
  try {
    const statuses = await sender.status(
      input.group.map((p) => ({
        key: p.id,
        providerBatchId: p.providerBatchId,
        providerItemId: p.providerItemId,
      })),
    );
    const byId = new Map(input.group.map((p) => [p.id, p]));
    for (const status of statuses) {
      const payout = byId.get(status.key);
      if (payout) await apply(deps, { payout, status, now: input.now });
    }
    return statuses.length;
  } catch (error) {
    if (!(error instanceof ProviderAuthError)) throw error;
    // Settled once the company connects the account again.
    await revokePayoutAccount(deps.db, {
      accountId: account.id,
      reason: "credentials_rejected",
      at: input.now,
    });
    deps.logger.warn(
      {
        workspaceId: first.workspaceId,
        provider: PROVIDER_NAMES[input.provider],
      },
      "payout provider refused the credentials; account ended",
    );
    return 0;
  }
}

/** A send still not accepted this long after it was asked for is stuck. */
const STUCK_SEND_MS = 60 * 60 * 1000;

/**
 * Queues again the sends of payouts asked to be sent an hour ago or more
 * that the provider still hasn't accepted (their job ran out of tries, or
 * was lost), so nothing stays "sending" for good. Safe: each goes out
 * under the same key, which the provider answers with the original batch,
 * and only within the resend window, while PayPal still knows the key.
 */
async function requeueStuckSends(deps: PayoutSendingDeps, now: Date) {
  const stuck = await deps.db
    .selectDistinct({ batchId: payouts.batchId, provider: payouts.sentVia })
    .from(payouts)
    .where(
      and(
        eq(payouts.livemode, deps.livemode),
        eq(payouts.status, "pending"),
        isNotNull(payouts.sentVia),
        isNull(payouts.sentAt),
        lt(payouts.sendRequestedAt, new Date(now.getTime() - STUCK_SEND_MS)),
        // Past its retries a handed-over one waits for the company instead.
        or(
          isNull(payouts.providerStatus),
          ne(payouts.providerStatus, SUBMITTED),
          gt(
            payouts.sendRequestedAt,
            new Date(now.getTime() - RESEND_WINDOW_MS),
          ),
        ),
      ),
    );
  for (const { batchId, provider } of stuck) {
    if (provider) await queuePayoutSend(deps.boss, { batchId, provider });
  }
  return stuck.length;
}

/**
 * Reads what happened to payouts sent through a provider and settles
 * them. One workspace's failure is logged and doesn't stop the others.
 */
export async function syncSentPayouts(
  deps: PayoutSendingDeps,
  now = new Date(),
): Promise<{ checked: number; requeued: number }> {
  const requeued = await requeueStuckSends(deps, now);
  const rows = await unsettled(deps, now);
  const groups = new Map<string, Payout[]>();
  for (const payout of rows) {
    const key = `${payout.workspaceId}:${payout.sentVia}`;
    groups.set(key, [...(groups.get(key) ?? []), payout]);
  }
  let checked = 0;
  for (const group of groups.values()) {
    const provider = group[0]?.sentVia;
    if (!provider) continue;
    try {
      checked += await syncGroup(deps, { group, provider, now });
    } catch (error) {
      deps.logger.error(
        { err: error, workspaceId: group[0]?.workspaceId },
        "checking sent payouts failed; tried again on the next run",
      );
    }
  }
  return { checked, requeued };
}
