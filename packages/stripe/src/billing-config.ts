import {
  type BillingPlan,
  type BillingTerms,
  parseMoney,
  USAGE_BASES,
} from "@dop/core";
import { z } from "zod";

/** Optional, where an empty value (as hosts store a cleared one) means unset. */
const optional = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.string().min(1).optional(),
);

/**
 * Our own billing of workspaces, shared by the API's and worker's env.
 * These are the default terms; staff can save newer ones from the
 * dashboard (billing_terms), which win from the month they start. Billing
 * is off unless a price is set here or there, so self-hosted installs
 * charge nothing.
 */
export const billingEnv = {
  /** The Stripe price a workspace subscribes to, in our own account. */
  BILLING_PRICE_ID: optional,
  /**
   * flat: the price above, charged by Stripe every month; percentage and
   * monthly_fee: a $0 price, with the month's fee added by us.
   */
  BILLING_MODEL: z.enum(["flat", "percentage", "monthly_fee"]).default("flat"),
  /** Monthly usage that stays free, in US dollars. */
  BILLING_FREE_UP_TO_USD: z
    .string()
    .regex(/^\d+(\.\d{1,2})?$/, "Dollars, like 10000 or 7500.50")
    .default("10000"),
  /** Percentage plans: the fee on usage above the free limit, like 1.5. */
  BILLING_RATE_PERCENT: z
    .string()
    .regex(/^\d{1,2}(\.\d{1,2})?$|^100$/, "A percentage, like 1.5")
    .default("1"),
  /** Monthly-fee plans: the fee for each month over the limit, like 49. */
  BILLING_MONTHLY_FEE_USD: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z
      .string()
      .regex(/^\d+(\.\d{1,2})?$/, "Dollars, like 49 or 49.99")
      .optional(),
  ),
  /** What usage is measured on; mrr is for monthly_fee plans. */
  BILLING_USAGE_BASIS: z.enum(USAGE_BASES).default("total_revenue"),
};

export type BillingEnv = z.infer<z.ZodObject<typeof billingEnv>>;

/** The install's default terms, from its env. */
export type BillingConfig = BillingTerms;

/** Basis points from a percentage string, exactly: "1.5" → 150. */
function basisPoints(percent: string): number {
  const [whole = "0", fraction = ""] = percent.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

function planOf(env: BillingEnv): BillingPlan {
  const freeUpTo = parseMoney(env.BILLING_FREE_UP_TO_USD, "USD");
  switch (env.BILLING_MODEL) {
    case "flat":
      return { model: "flat", freeUpTo };
    case "percentage":
      return {
        model: "percentage",
        freeUpTo,
        basisPoints: basisPoints(env.BILLING_RATE_PERCENT),
      };
    case "monthly_fee": {
      const fee = env.BILLING_MONTHLY_FEE_USD
        ? parseMoney(env.BILLING_MONTHLY_FEE_USD, "USD")
        : null;
      if (!fee || fee.amount <= 0n) {
        throw new Error(
          "Set BILLING_MONTHLY_FEE_USD (more than 0) for a monthly_fee plan",
        );
      }
      return { model: "monthly_fee", freeUpTo, fee };
    }
  }
}

/** The default terms from the env, or null when the env sets no price. */
export function billingConfig(env: BillingEnv): BillingConfig | null {
  if (!env.BILLING_PRICE_ID) return null;
  if (
    env.BILLING_USAGE_BASIS === "mrr" &&
    env.BILLING_MODEL !== "monthly_fee"
  ) {
    throw new Error("BILLING_USAGE_BASIS=mrr needs BILLING_MODEL=monthly_fee");
  }
  return {
    priceId: env.BILLING_PRICE_ID,
    plan: planOf(env),
    basis: env.BILLING_USAGE_BASIS,
  };
}
