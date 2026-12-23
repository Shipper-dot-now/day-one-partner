import type { Money } from "@dop/core";
import { z } from "zod";
import type { Stripe } from "./client.ts";

// Our own Stripe account billing workspaces: these calls and readers are
// about our customers, not the connected accounts commissions come from.

/** Our customer for a workspace; the key makes a retry return the same one. */
export async function createBillingCustomer(
  stripe: Stripe,
  input: {
    workspaceId: string;
    name: string;
    email: string;
    /** The billing country given: Checkout starts on it. */
    country: string;
  },
): Promise<string> {
  const customer = await stripe.customers.create(
    {
      name: input.name,
      email: input.email,
      address: { country: input.country },
      metadata: { workspaceId: input.workspaceId },
    },
    {
      idempotencyKey: `billing-customer:${input.workspaceId}:${input.country}`,
    },
  );
  return customer.id;
}

/** Moves our customer to the billing country it just gave. */
export async function setBillingCountry(
  stripe: Stripe,
  input: { customerId: string; country: string },
): Promise<void> {
  await stripe.customers.update(input.customerId, {
    address: { country: input.country },
  });
}

/**
 * A hosted Checkout page that subscribes the workspace to our price. Every
 * subscription renews on the 1st (UTC), with the first part-month
 * prorated, so a billing period is exactly the calendar month our usage is
 * measured in and terms change between periods, never inside one.
 */
export async function createBillingCheckout(
  stripe: Stripe,
  input: {
    workspaceId: string;
    customerId: string;
    priceId: string;
    successUrl: string;
    cancelUrl: string;
    /** The start of next month (UTC). */
    renewsFrom: Date;
  },
): Promise<string> {
  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    customer: input.customerId,
    client_reference_id: input.workspaceId,
    line_items: [{ price: input.priceId, quantity: 1 }],
    subscription_data: {
      metadata: { workspaceId: input.workspaceId },
      billing_cycle_anchor: Math.floor(input.renewsFrom.getTime() / 1000),
    },
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
  });
  if (!session.url) throw new Error("Stripe returned a Checkout without a URL");
  return session.url;
}

/** Stripe's billing portal, where the workspace manages its subscription. */
export async function createBillingPortal(
  stripe: Stripe,
  input: { customerId: string; returnUrl: string },
): Promise<string> {
  const session = await stripe.billingPortal.sessions.create({
    customer: input.customerId,
    return_url: input.returnUrl,
  });
  return session.url;
}

/**
 * Adds a month's usage fee to the customer's next invoice, once. A fee for
 * the month already waiting on the customer is returned instead of a second
 * one, so a retry long after Stripe's idempotency window still can't
 * double-charge.
 */
export async function addUsageFee(
  stripe: Stripe,
  input: { customerId: string; workspaceId: string; month: string; fee: Money },
): Promise<string> {
  const existing = await stripe.invoiceItems
    .list({ customer: input.customerId, limit: 100 })
    .autoPagingToArray({ limit: 1_000 });
  const already = existing.find(
    ({ metadata }) =>
      metadata?.kind === "usage_fee" && metadata.month === input.month,
  );
  if (already) return already.id;
  const item = await stripe.invoiceItems.create(
    {
      customer: input.customerId,
      amount: Number(input.fee.amount),
      currency: input.fee.currency.toLowerCase(),
      description: `Day One Partner usage fee for ${input.month}`,
      metadata: {
        kind: "usage_fee",
        month: input.month,
        workspaceId: input.workspaceId,
      },
    },
    { idempotencyKey: `usage-fee:${input.workspaceId}:${input.month}` },
  );
  return item.id;
}

const ref = z
  .union([z.string(), z.object({ id: z.string() })])
  .nullish()
  .transform((value) =>
    typeof value === "string" ? value : (value?.id ?? null),
  );

export type BillingSubscription = {
  subscriptionId: string;
  customerId: string;
  status: string;
  currentPeriodEnd: Date | null;
  /** The price of its (single) item; null if Stripe left items out. */
  priceId: string | null;
};

const Subscription = z.object({
  id: z.string(),
  customer: ref,
  status: z.string(),
  // Before 2025-03-31.basil the period was on the subscription; since,
  // it's on each item.
  current_period_end: z.number().int().nullish(),
  items: z
    .object({
      data: z.array(
        z.object({
          current_period_end: z.number().int().nullish(),
          price: z.object({ id: z.string() }).nullish(),
        }),
      ),
    })
    .nullish(),
});

/** A subscription of ours, from either API shape. */
export function readBillingSubscription(object: unknown): BillingSubscription {
  const subscription = Subscription.parse(object);
  if (!subscription.customer) throw new Error("Subscription without customer");
  const end =
    subscription.items?.data[0]?.current_period_end ??
    subscription.current_period_end ??
    null;
  return {
    subscriptionId: subscription.id,
    customerId: subscription.customer,
    status: subscription.status,
    currentPeriodEnd: end === null ? null : new Date(end * 1000),
    priceId: subscription.items?.data[0]?.price?.id ?? null,
  };
}

const CheckoutSession = z.object({
  mode: z.string(),
  customer: ref,
  subscription: ref,
  client_reference_id: z.string().nullish(),
});

/** Which workspace a completed subscription Checkout was for, if ours. */
export function readBillingCheckout(object: unknown): {
  workspaceId: string;
  customerId: string;
  subscriptionId: string;
} | null {
  const session = CheckoutSession.parse(object);
  if (
    session.mode !== "subscription" ||
    !session.client_reference_id ||
    !session.customer ||
    !session.subscription
  ) {
    return null;
  }
  return {
    workspaceId: session.client_reference_id,
    customerId: session.customer,
    subscriptionId: session.subscription,
  };
}

/**
 * A finished subscription Checkout, read from Stripe as the owner comes
 * back from it, so a new card counts at once instead of when the webhook
 * lands. Null while it isn't complete, or if it isn't one of ours.
 */
export async function finishedBillingCheckout(
  stripe: Stripe,
  sessionId: string,
): Promise<{
  workspaceId: string;
  customerId: string;
  subscription: BillingSubscription;
} | null> {
  const session = await stripe.checkout.sessions.retrieve(sessionId, {
    expand: ["subscription"],
  });
  const checkout = readBillingCheckout(session);
  if (session.status !== "complete" || !checkout) return null;
  if (typeof session.subscription !== "object" || !session.subscription) {
    return null;
  }
  return {
    workspaceId: checkout.workspaceId,
    customerId: checkout.customerId,
    subscription: readBillingSubscription(session.subscription),
  };
}
