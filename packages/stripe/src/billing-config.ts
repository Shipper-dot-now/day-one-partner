import {
  type BillingPlan,
  parseMoney,
  USAGE_BASES,
  type UsageBasis,
} from "@dop/core";
import { z } from "zod";

/** Optional, where an empty value (as hosts store a cleared one) means unset. */
const optional = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.string().min(1).optional(),
);

/**
 * Our own billing of workspaces, shared by the API's and worker's env.
 * Billing is off unless BILLING_PRICE_ID is set, so self-hosted installs
 * charge nothing.
 */
export const billingEnv = {
  /** The Stripe price a workspace subscribes to, in our own account. */
  BILLING_PRICE_ID: optional,
  /** flat: the price above, charged by Stripe; percentage: a fee we add. */
  BILLING_MODEL: z.enum(["flat", "percentage"]).default("flat"),
  /** Monthly usage that stays free, in US dollars. */
  BILLING_FREE_UP_TO_USD: z
    .string()
    .regex(/^\d+(\.\d{1,2})?$/, "Dollars, like 5000 or 7500.50")
    .default("5000"),
  /** Percentage plans: the fee on usage above the free limit, like 1.5. */
  BILLING_RATE_PERCENT: z
    .string()
    .regex(/^\d{1,2}(\.\d{1,2})?$|^100$/, "A percentage, like 1.5")
    .default("1"),
  /** What usage is measured on. */
  BILLING_USAGE_BASIS: z.enum(USAGE_BASES).default("affiliate_revenue"),
};

export type BillingEnv = z.infer<z.ZodObject<typeof billingEnv>>;

export type BillingConfig = {
  priceId: string;
  plan: BillingPlan;
  basis: UsageBasis;
};

/** Basis points from a percentage string, exactly: "1.5" → 150. */
function basisPoints(percent: string): number {
  const [whole = "0", fraction = ""] = percent.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

/** The billing settings, or null when billing is off. */
export function billingConfig(env: BillingEnv): BillingConfig | null {
  if (!env.BILLING_PRICE_ID) return null;
  const freeUpTo = parseMoney(env.BILLING_FREE_UP_TO_USD, "USD");
  const plan: BillingPlan =
    env.BILLING_MODEL === "flat"
      ? { model: "flat", freeUpTo }
      : {
          model: "percentage",
          freeUpTo,
          basisPoints: basisPoints(env.BILLING_RATE_PERCENT),
        };
  return {
    priceId: env.BILLING_PRICE_ID,
    plan,
    basis: env.BILLING_USAGE_BASIS,
  };
}
