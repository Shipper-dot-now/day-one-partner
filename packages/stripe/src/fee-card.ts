import { z } from "zod";
import type { Stripe } from "./client.ts";

const idOf = (value: string | { id: string } | null | undefined) =>
  typeof value === "string" ? value : (value?.id ?? null);

/** Subscriptions Stripe no longer lets us change. */
const ENDED = new Set(["canceled", "incomplete_expired"]);

/**
 * The card the owner last saved in the billing portal, made the one their
 * fees are charged to. The portal sets it as the customer's default, but
 * Checkout put the first card on the subscription, and Stripe charges and
 * retries the subscription's card first, so without this a declined card
 * would keep being tried. Null while the customer has no default card.
 */
export async function adoptSavedCard(
  stripe: Stripe,
  input: { customerId: string; subscriptionId: string },
): Promise<string | null> {
  const customer = await stripe.customers.retrieve(input.customerId);
  if (customer.deleted) return null;
  const card = idOf(customer.invoice_settings.default_payment_method);
  if (!card) return null;
  const subscription = await stripe.subscriptions.retrieve(
    input.subscriptionId,
  );
  if (
    !ENDED.has(subscription.status) &&
    idOf(subscription.default_payment_method) !== card
  ) {
    await stripe.subscriptions.update(input.subscriptionId, {
      default_payment_method: card,
    });
  }
  return card;
}

const CustomerUpdated = z.object({
  object: z.object({ id: z.string(), object: z.literal("customer") }),
  previous_attributes: z.record(z.string(), z.unknown()).nullish(),
});

/**
 * The customer whose default card just changed, from a `customer.updated`
 * event's data; null for any other change.
 */
export function readCardChange(data: unknown): string | null {
  const parsed = CustomerUpdated.safeParse(data);
  if (!parsed.success) return null;
  const changed = parsed.data.previous_attributes ?? {};
  return "invoice_settings" in changed ? parsed.data.object.id : null;
}
