import type { Stripe } from "@dop/stripe";
import { KEPT_METHODS, methodsToTurnOff } from "./payment-methods.ts";

/** Finds our $0 monthly price again on every run instead of adding another. */
const PRICE_LOOKUP_KEY = "dop_monthly_fee_card";

/**
 * The $0 monthly price a workspace subscribes to: it keeps their card on
 * file, and the monthly fee is charged on its own invoice.
 */
export async function ensureZeroPrice(stripe: Stripe): Promise<string> {
  const { data } = await stripe.prices.list({
    lookup_keys: [PRICE_LOOKUP_KEY],
    active: true,
    limit: 1,
  });
  if (data[0]) return data[0].id;
  const price = await stripe.prices.create({
    currency: "usd",
    unit_amount: 0,
    recurring: { interval: "month" },
    lookup_key: PRICE_LOOKUP_KEY,
    product_data: { name: "Day One Partner" },
  });
  return price.id;
}

const PORTAL: Stripe.BillingPortal.ConfigurationUpdateParams = {
  business_profile: { headline: "Day One Partner billing" },
  features: {
    payment_method_update: { enabled: true },
    invoice_history: { enabled: true },
    customer_update: {
      enabled: true,
      allowed_updates: ["email", "name", "address", "tax_id"],
    },
    subscription_cancel: {
      enabled: true,
      mode: "at_period_end",
      proration_behavior: "none",
    },
    // One plan: nothing to switch to.
    subscription_update: { enabled: false },
  },
};

/**
 * The billing portal our "Update card" button opens: new card, invoices,
 * cancel. Stripe's API can change the default portal but not make one the
 * default, so with none yet this creates one and says so.
 */
export async function setUpPortal(
  stripe: Stripe,
): Promise<"updated" | "needs_default"> {
  const { data } = await stripe.billingPortal.configurations.list({
    is_default: true,
    limit: 1,
  });
  if (data[0]) {
    await stripe.billingPortal.configurations.update(data[0].id, PORTAL);
    return "updated";
  }
  await stripe.billingPortal.configurations.create(
    PORTAL as Stripe.BillingPortal.ConfigurationCreateParams,
  );
  const again = await stripe.billingPortal.configurations.list({
    is_default: true,
    limit: 1,
  });
  return again.data[0] ? "updated" : "needs_default";
}

const set = (method: string, preference: "on" | "off") =>
  ({
    [method]: { display_preference: { preference } },
  }) as Stripe.PaymentMethodConfigurationUpdateParams;

/**
 * Our own account's payment methods: cards and card wallets on, every
 * other method off. Not the configurations Stripe keeps for connected
 * accounts. Returns what was turned off, and anything Stripe refused.
 */
export async function limitPaymentMethods(
  stripe: Stripe,
): Promise<{ turnedOff: string[]; refused: string[] }> {
  const configurations = await stripe.paymentMethodConfigurations
    .list({ limit: 100 })
    .autoPagingToArray({ limit: 1_000 });
  const ours = configurations.find(
    (configuration) =>
      configuration.is_default &&
      !configuration.parent &&
      !configuration.application,
  );
  if (!ours) throw new Error("No default payment method configuration found");
  const turnedOff: string[] = [];
  const refused: string[] = [];
  const changes: [string, "on" | "off"][] = [
    ...methodsToTurnOff(ours).map((m): [string, "off"] => [m, "off"]),
    ...[...KEPT_METHODS].map((m): [string, "on"] => [m, "on"]),
  ];
  for (const [method, preference] of changes) {
    try {
      await stripe.paymentMethodConfigurations.update(
        ours.id,
        set(method, preference),
      );
      if (preference === "off") turnedOff.push(method);
    } catch {
      // A method Stripe doesn't offer this account can't be switched.
      if (preference === "off") refused.push(method);
    }
  }
  return { turnedOff, refused };
}
