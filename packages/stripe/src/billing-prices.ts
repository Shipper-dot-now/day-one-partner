import type { BillingPlan } from "@dop/core";
import { type Stripe, stripeErrorKind } from "./client.ts";

// Prices in our own Stripe account that workspaces subscribe to.

export type PriceProblem =
  | "price_missing"
  | "price_inactive"
  | "price_not_monthly"
  | "price_not_usd"
  | "price_not_zero";

/**
 * Whether a price can carry our plan: active, billed every month, in US
 * dollars, and $0 for a percentage or monthly-fee plan (its fee is added to
 * the invoice separately, so a non-zero price would charge twice).
 */
export async function checkBillingPrice(
  stripe: Stripe,
  input: { priceId: string; model: BillingPlan["model"] },
): Promise<PriceProblem | null> {
  let price: Awaited<ReturnType<Stripe["prices"]["retrieve"]>>;
  try {
    price = await stripe.prices.retrieve(input.priceId);
  } catch (error) {
    if (stripeErrorKind(error) === "resource_missing") return "price_missing";
    throw error;
  }
  if (!price.active) return "price_inactive";
  const { recurring } = price;
  if (recurring?.interval !== "month" || recurring.interval_count !== 1) {
    return "price_not_monthly";
  }
  if (price.currency !== "usd") return "price_not_usd";
  if (input.model !== "flat" && price.unit_amount !== 0) {
    return "price_not_zero";
  }
  return null;
}

/**
 * Moves a subscription to a price from its next renewal: nothing is
 * charged or credited now. A subscription already on the price is left
 * alone, so running this again is harmless.
 */
export async function moveSubscriptionPrice(
  stripe: Stripe,
  input: { subscriptionId: string; priceId: string },
): Promise<"moved" | "already_on_price"> {
  const subscription = await stripe.subscriptions.retrieve(
    input.subscriptionId,
  );
  const [item, ...others] = subscription.items.data;
  if (!item || others.length > 0) {
    throw new Error(`Subscription ${input.subscriptionId} isn't one price`);
  }
  if (item.price.id === input.priceId) return "already_on_price";
  await stripe.subscriptions.update(
    input.subscriptionId,
    {
      items: [{ id: item.id, price: input.priceId }],
      proration_behavior: "none",
    },
    // No fixed idempotency key: a price changed back and forth within a day
    // would replay an old answer. The SDK keys its own retries, and the
    // check above makes running this again harmless.
  );
  return "moved";
}
