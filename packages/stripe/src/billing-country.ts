import { isBlockedCountry } from "@dop/core";
import { type Database, workspaceBilling } from "@dop/db";
import { and, eq } from "drizzle-orm";
import type { Stripe } from "./client.ts";

type Expandable<T> = string | T | null | undefined;
type Card = Stripe.PaymentMethod;

const read = <T>(value: Expandable<T>): T | null =>
  value && typeof value === "object" ? value : null;

const ENDED = new Set(["canceled", "incomplete_expired"]);

/**
 * The billing countries Stripe has for a subscription: its card's billing
 * address, the customer's default card's and the customer's own. Where the
 * card was issued is never looked at: a card from anywhere is fine.
 */
async function billingCountries(stripe: Stripe, subscriptionId: string) {
  const subscription = await stripe.subscriptions.retrieve(subscriptionId, {
    expand: [
      "default_payment_method",
      "customer.invoice_settings.default_payment_method",
    ],
  });
  const found = read<Stripe.Customer | Stripe.DeletedCustomer>(
    subscription.customer,
  );
  const customer = found && !found.deleted ? found : null;
  const cards = [
    read<Card>(subscription.default_payment_method),
    read<Card>(customer?.invoice_settings?.default_payment_method),
  ];
  return {
    status: subscription.status,
    countries: [
      ...cards.map((card) => card?.billing_details?.address?.country),
      customer?.address?.country,
    ],
  };
}

type Input = {
  workspaceId: string;
  livemode: boolean;
  /** The subscription to check; the one the workspace follows by default. */
  subscriptionId?: string;
  now: Date;
};

/**
 * Whether the billing country was changed, on one of Stripe's own pages,
 * to one we can't bill. Checked as a new card arrives and again before
 * each fee. If so the subscription is cancelled with nothing invoiced, the
 * card is no longer the default, and the workspace is back to needing one.
 *
 * Only for workspaces that gave their country at checkout: those with a
 * card from before stay as they are.
 */
export async function refuseBlockedCountry(
  db: Database,
  stripe: Stripe,
  input: Input,
): Promise<boolean> {
  const mine = and(
    eq(workspaceBilling.workspaceId, input.workspaceId),
    eq(workspaceBilling.livemode, input.livemode),
  );
  const [row] = await db.select().from(workspaceBilling).where(mine);
  const subscriptionId = input.subscriptionId ?? row?.stripeSubscriptionId;
  if (!row?.billingCountry || !subscriptionId) return false;

  const { status, countries } = await billingCountries(stripe, subscriptionId);
  if (!countries.some(isBlockedCountry)) {
    if (row.countryRefusedAt && !ENDED.has(status)) {
      await db
        .update(workspaceBilling)
        .set({ countryRefusedAt: null })
        .where(mine);
    }
    return false;
  }
  if (!ENDED.has(status)) {
    await stripe.subscriptions.cancel(subscriptionId, {
      invoice_now: false,
      prorate: false,
    });
    await stripe.customers.update(row.stripeCustomerId, {
      invoice_settings: { default_payment_method: "" },
    });
  }
  const followsAnother =
    row.stripeSubscriptionId &&
    row.stripeSubscriptionId !== subscriptionId &&
    !ENDED.has(row.subscriptionStatus ?? "");
  if (!followsAnother) {
    await db
      .update(workspaceBilling)
      .set({
        stripeSubscriptionId: subscriptionId,
        subscriptionStatus: "canceled",
        countryRefusedAt: input.now,
        problemSince: row.problemSince ?? input.now,
        subscriptionEventAt: input.now,
      })
      .where(mine);
  }
  return true;
}
