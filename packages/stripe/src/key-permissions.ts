import type Stripe from "stripe";

/**
 * Everything a restricted key must be able to read, each with the label the
 * Stripe Dashboard shows and a cheap request that fails without it. All
 * read-only: the key can't move money, change billing or write anything.
 */
export const KEY_PERMISSIONS = [
  {
    id: "connected_account_read",
    label: "Accounts",
    why: "identify which Stripe account the key belongs to",
    probe: (stripe: Stripe) => stripe.accounts.retrieveCurrent(),
  },
  {
    id: "event_read",
    label: "Events",
    why: "pick up new payments, refunds and subscription changes",
    probe: (stripe: Stripe) => stripe.events.list({ limit: 1 }),
  },
  {
    id: "checkout_session_read",
    label: "Checkout Sessions",
    why: "see which affiliate referred each checkout",
    probe: (stripe: Stripe) => stripe.checkout.sessions.list({ limit: 1 }),
  },
  {
    id: "customer_read",
    label: "Customers",
    why: "link customers to the affiliate who referred them",
    probe: (stripe: Stripe) => stripe.customers.list({ limit: 1 }),
  },
  {
    id: "subscription_read",
    label: "Subscriptions",
    why: "calculate recurring commissions",
    probe: (stripe: Stripe) => stripe.subscriptions.list({ limit: 1 }),
  },
  {
    id: "invoice_read",
    label: "Invoices",
    why: "calculate commissions from paid invoices",
    probe: (stripe: Stripe) =>
      Promise.all([
        stripe.invoices.list({ limit: 1 }),
        stripe.invoicePayments.list({ limit: 1 }),
      ]),
  },
  {
    id: "charge_read",
    label: "Charges and Refunds",
    why: "reverse commissions when payments are refunded",
    probe: (stripe: Stripe) =>
      Promise.all([
        stripe.charges.list({ limit: 1 }),
        stripe.refunds.list({ limit: 1 }),
      ]),
  },
  {
    id: "dispute_read",
    label: "Disputes",
    why: "hold commissions while a payment is disputed",
    probe: (stripe: Stripe) => stripe.disputes.list({ limit: 1 }),
  },
  {
    id: "promotion_code_read",
    label: "Promotion Codes",
    why: "credit sales made with an affiliate's discount code",
    probe: (stripe: Stripe) => stripe.promotionCodes.list({ limit: 1 }),
  },
  {
    id: "coupon_read",
    label: "Coupons",
    why: "check the discount a referred customer gets",
    probe: (stripe: Stripe) => stripe.coupons.list({ limit: 1 }),
  },
] as const;

export type KeyPermission = (typeof KEY_PERMISSIONS)[number];

const KEY_NAME = "Day One Partner";

/**
 * Opens Stripe's "create restricted key" form with our name and
 * permissions filled in. Stripe doesn't document these parameters, so the
 * form may need finishing by hand; the key is checked when it's pasted.
 */
export function createKeyUrl(livemode: boolean): string {
  const url = new URL(
    livemode
      ? "https://dashboard.stripe.com/apikeys/create"
      : "https://dashboard.stripe.com/test/apikeys/create",
  );
  url.searchParams.set("name", KEY_NAME);
  for (const permission of KEY_PERMISSIONS) {
    url.searchParams.append("permissions[]", `rak_${permission.id}`);
  }
  return url.toString();
}
