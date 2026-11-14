import { money, paypalApiAmount } from "@dop/core";
import { ProviderRequestError } from "../http.ts";
import type {
  OutgoingPayment,
  PaymentOutcome,
  PaymentStatus,
  PayoutSender,
} from "../payout-sender.ts";
import type { PayPalClient, PayPalItem } from "./client.ts";

/** PayPal takes at most this many items in one batch. */
export const PAYPAL_BATCH_MAX = 15_000;

/**
 * PayPal's item statuses in our terms. Unclaimed money has left the
 * company's balance (it comes back as RETURNED if never claimed in 30
 * days). Anything PayPal adds later counts as still pending.
 */
const OUTCOMES: Record<string, PaymentOutcome> = {
  SUCCESS: "paid",
  UNCLAIMED: "paid",
  PENDING: "pending",
  ONHOLD: "pending",
  NEW: "pending",
  FAILED: "failed",
  BLOCKED: "failed",
  DENIED: "failed",
  RETURNED: "returned",
  REFUNDED: "returned",
  REVERSED: "returned",
};

const REASONS: Record<string, string> = {
  UNCLAIMED:
    "Sent; the promoter hasn't accepted it yet. PayPal returns it if it's not claimed within 30 days.",
  RETURNED: "PayPal returned it: it wasn't claimed within 30 days.",
  REFUNDED: "PayPal refunded it to your balance.",
  REVERSED: "PayPal reversed it.",
  BLOCKED: "PayPal blocked it.",
};

function statusOf(key: string, item: PayPalItem | undefined, denied: boolean) {
  const providerStatus =
    item?.transaction_status ?? (denied ? "DENIED" : "PENDING");
  const outcome = OUTCOMES[providerStatus] ?? "pending";
  const error = item?.errors?.message ?? item?.errors?.name ?? null;
  return {
    key,
    outcome,
    providerStatus,
    providerItemId: item?.payout_item_id ?? null,
    reason:
      error ??
      REASONS[providerStatus] ??
      (outcome === "failed" ? "PayPal didn't send it." : null),
  } satisfies PaymentStatus;
}

/** Our payout keys, grouped by the PayPal batch they were sent in. */
function byBatch(
  sent: { key: string; providerBatchId: string | null }[],
): Map<string, string[]> {
  const batches = new Map<string, string[]>();
  for (const payment of sent) {
    if (!payment.providerBatchId) continue;
    const keys = batches.get(payment.providerBatchId) ?? [];
    keys.push(payment.key);
    batches.set(payment.providerBatchId, keys);
  }
  return batches;
}

/** Every item of a PayPal batch, by our key, across its pages. */
async function readBatch(client: PayPalClient, batchId: string) {
  const items = new Map<string, PayPalItem>();
  let denied = false;
  for (let page = 1; ; page++) {
    const batch = await client.batch(batchId, page);
    denied = batch.batch_header.batch_status === "DENIED";
    for (const item of batch.items) {
      const key = item.payout_item.sender_item_id;
      if (key) items.set(key, item);
    }
    if (page >= (batch.total_pages ?? 1)) return { items, denied };
  }
}

/** A batch this app can't see (made by another app): null; else rethrown. */
function unseen(error: unknown): null {
  if (error instanceof ProviderRequestError && error.status === 404)
    return null;
  throw error;
}

/** Sends payouts through the company's own PayPal account. */
export function paypalSender(client: PayPalClient): PayoutSender {
  return {
    async prepare() {
      await client.app();
    },
    async send(payments: OutgoingPayment[], batch) {
      if (payments.length > PAYPAL_BATCH_MAX)
        throw new RangeError(`PayPal takes ${PAYPAL_BATCH_MAX} at most`);
      const providerBatchId = await client.createBatch({
        senderBatchId: batch.key,
        payload: {
          sender_batch_header: {
            sender_batch_id: batch.key,
            recipient_type: "EMAIL",
            email_subject: "You've been paid your affiliate commissions",
            email_message: payments[0]?.note ?? "Your affiliate commissions",
          },
          items: payments.map((payment) => ({
            recipient_type: "EMAIL",
            receiver: payment.recipientEmail,
            amount: {
              value: paypalApiAmount(money(payment.amount, payment.currency)),
              currency: payment.currency,
            },
            note: payment.note,
            sender_item_id: payment.key,
          })),
        },
      });
      return {
        providerBatchId,
        // PayPal names each item only once the batch is processed.
        items: payments.map((payment) => ({
          key: payment.key,
          providerItemId: null,
          error: null,
        })),
      };
    },
    async status(sent) {
      const results: PaymentStatus[] = [];
      for (const [batchId, keys] of byBatch(sent)) {
        const batch = await readBatch(client, batchId).catch(unseen);
        for (const key of keys)
          results.push(
            batch
              ? statusOf(key, batch.items.get(key), batch.denied)
              : {
                  key,
                  outcome: "pending",
                  providerStatus: "UNKNOWN",
                  reason:
                    "The connected PayPal app can't see the batch this was sent in (PayPal was connected to another app since). Check PayPal, then settle it by hand.",
                },
          );
      }
      return results;
    },
  };
}
