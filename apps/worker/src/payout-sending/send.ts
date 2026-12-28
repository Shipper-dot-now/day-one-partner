import {
  organization,
  type Payout,
  type PayoutAccount,
  payouts,
} from "@dop/db";
import {
  findPayoutAccount,
  markSubmitted,
  type PayoutProvider,
  pastResendWindow,
  REFUSED,
  SUBMITTED,
} from "@dop/payouts";
import { PAYPAL_BATCH_MAX, type SentPayments } from "@dop/providers";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { onSendError, release } from "./send-errors.ts";
import { type PayoutSendingDeps, PROVIDER_NAMES, senderFor } from "./sender.ts";

/** The batch's payouts asked to be sent through `provider`, not yet accepted. */
function unsent(deps: PayoutSendingDeps, input: SendInput) {
  return deps.db
    .select()
    .from(payouts)
    .where(
      and(
        eq(payouts.batchId, input.batchId),
        eq(payouts.sentVia, input.provider),
        eq(payouts.status, "pending"),
        isNull(payouts.sentAt),
      ),
    )
    .orderBy(asc(payouts.id));
}

type SendInput = { batchId: string; provider: PayoutProvider };

/** Records what the provider accepted, once. */
async function recordSent(
  deps: PayoutSendingDeps,
  input: { sent: SentPayments; now: Date },
) {
  for (const item of input.sent.items) {
    await deps.db
      .update(payouts)
      .set({
        sentAt: input.now,
        providerBatchId: input.sent.providerBatchId,
        providerItemId: item.providerItemId,
        providerStatus: item.error ? REFUSED : "PENDING",
        providerError: item.error,
      })
      .where(and(eq(payouts.id, item.key), isNull(payouts.sentAt)));
  }
}

/**
 * While sending is off (see AUTOMATIC_PAYOUTS_RELEASED): gives payouts
 * asked to be sent earlier back to the company to pay by hand. Any PayPal
 * may already have stay as they are.
 */
export async function handBackBatch(
  deps: PayoutSendingDeps,
  input: SendInput,
): Promise<"released" | "nothing"> {
  const [first] = await unsent(deps, input);
  if (!first) return "nothing";
  await release(deps, {
    ...input,
    workspaceId: first.workspaceId,
    reason: `Sending through ${PROVIDER_NAMES[input.provider]} is off for now, so pay these by hand.`,
    madeNothingFor: [],
  });
  return "released";
}

/**
 * Sends a batch's payouts through the company's connected account. Each
 * send request goes out under one key (the batch and when sending was
 * asked for), so a retry after a timeout returns PayPal's original batch
 * instead of paying twice. A batch the provider refused goes back to the
 * company to pay by hand, with the reason. Payouts that may have reached
 * the provider are never handed back: if its key stops working they stay
 * sending until it's connected again. Anything else is retried.
 */
export async function sendPayoutBatch(
  deps: PayoutSendingDeps,
  input: SendInput,
  now = new Date(),
): Promise<"sent" | "released" | "nothing"> {
  const pending = await unsent(deps, input);
  const first = pending[0];
  if (!first) return "nothing";
  const { workspaceId, livemode } = first;
  const account = await findPayoutAccount(deps.db, {
    workspaceId,
    provider: input.provider,
    livemode,
  });
  const sender = account && senderFor(deps, account);
  const name = PROVIDER_NAMES[input.provider];
  if (!account || !sender) {
    await release(deps, {
      ...input,
      workspaceId,
      reason: `${name} was disconnected before the payouts were sent. Any that were already on their way finish once you connect ${name} again.`,
      madeNothingFor: [],
    });
    return "released";
  }
  const sendable = await holdPastRetries(deps, {
    pending: await holdIfReconnected(deps, { pending, account, name }),
    name,
    now,
  });
  if (!sendable.length) return "nothing";
  const [company] = await deps.db
    .select({ name: organization.name })
    .from(organization)
    .where(eq(organization.id, workspaceId));
  const note = `Affiliate commissions from ${company?.name ?? "your program"}`;
  // The payouts of the send PayPal is answering, should it refuse it.
  let inFlight: string[] = [];
  try {
    await sender.prepare();
    for (const { key, group } of await sendsOf(deps, input, sendable)) {
      // From here the provider may have them, until its answer is stored.
      // Only those still pending go: one settled by hand meanwhile stays.
      const submitted = new Set(
        await markSubmitted(deps.db, {
          workspaceId,
          payoutIds: group.map((payout) => payout.id),
          now,
        }),
      );
      const sending = group.filter((payout) => submitted.has(payout.id));
      if (!sending.length) continue;
      inFlight = sending.map((payout) => payout.id);
      const sent = await sender.send(
        sending.map((payout) => ({
          key: payout.id,
          amount: payout.amount,
          currency: payout.currency,
          recipientEmail: payout.recipientEmail,
          recipientName: payout.recipientName,
          note,
        })),
        { key },
      );
      await recordSent(deps, { sent, now });
      inFlight = [];
    }
    return "sent";
  } catch (error) {
    return onSendError(deps, {
      ...input,
      error,
      account,
      workspaceId,
      now,
      inFlight,
    });
  }
}

/**
 * Payouts submitted before the account was connected again may have gone
 * from the previous PayPal app, which the new one can't see: they're
 * never sent again by themselves. The company checks and settles them by
 * hand.
 */
async function holdIfReconnected(
  deps: PayoutSendingDeps,
  input: { pending: Payout[]; account: PayoutAccount; name: string },
): Promise<Payout[]> {
  const { pending, account, name } = input;
  const unsure = (payout: Payout) =>
    payout.providerStatus === SUBMITTED &&
    payout.sendRequestedAt !== null &&
    account.connectedAt > payout.sendRequestedAt;
  const held = pending.filter(unsure);
  if (held.length)
    await deps.db
      .update(payouts)
      .set({
        providerError: `${name} was connected again after this was submitted, so it may have gone from the previous app. Check ${name}, then settle it by hand.`,
      })
      .where(
        inArray(
          payouts.id,
          held.map((payout) => payout.id),
        ),
      );
  return pending.filter((payout) => !unsure(payout));
}

/**
 * Payouts handed over with the answer lost for longer than the resend
 * window aren't sent again: PayPal stops recognising the key after 30
 * days, so a late retry could pay twice. The company checks and settles
 * them by hand.
 */
async function holdPastRetries(
  deps: PayoutSendingDeps,
  input: { pending: Payout[]; name: string; now: Date },
): Promise<Payout[]> {
  const { pending, name, now } = input;
  const held = pending.filter((payout) => pastResendWindow(payout, now));
  if (held.length)
    await deps.db
      .update(payouts)
      .set({
        providerError: `${name} never confirmed these after several days of trying, so we stopped sending them. Check ${name}: if it paid them, record them paid; if not, record them not sent.`,
      })
      .where(
        inArray(
          payouts.id,
          held.map((payout) => payout.id),
        ),
      );
  return pending.filter((payout) => !pastResendWindow(payout, now));
}

/**
 * Our sends: one per request to send, split under the provider's limit,
 * each under its own key. A payout's chunk is fixed by its place among
 * every payout of its request (sent or not), so a retry after some
 * chunks went sends the rest under the same keys as before.
 */
async function sendsOf(
  deps: PayoutSendingDeps,
  input: SendInput,
  pending: Payout[],
): Promise<{ key: string; group: Payout[] }[]> {
  const sends = new Map<string, Payout[]>();
  const requests = new Map<number, Date>();
  for (const payout of pending)
    if (payout.sendRequestedAt)
      requests.set(payout.sendRequestedAt.getTime(), payout.sendRequestedAt);
  for (const [at, requestedAt] of requests) {
    const all = await deps.db
      .select({ id: payouts.id })
      .from(payouts)
      .where(
        and(
          eq(payouts.batchId, input.batchId),
          eq(payouts.sentVia, input.provider),
          eq(payouts.sendRequestedAt, requestedAt),
        ),
      )
      .orderBy(asc(payouts.id));
    const chunkOf = new Map(
      all.map((row, index) => [row.id, Math.floor(index / PAYPAL_BATCH_MAX)]),
    );
    for (const payout of pending) {
      if (payout.sendRequestedAt?.getTime() !== at) continue;
      const chunk = chunkOf.get(payout.id) ?? 0;
      // Fixed when sending was asked for; worked out only for payouts
      // asked to be sent before keys were stored.
      const key =
        payout.sendKey ?? `${input.batchId}-${at}${chunk ? `-${chunk}` : ""}`;
      sends.set(key, [...(sends.get(key) ?? []), payout]);
    }
  }
  return [...sends].map(([key, group]) => ({ key, group }));
}
