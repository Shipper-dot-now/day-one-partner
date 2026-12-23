import type { BillingTerms } from "@dop/core";
import { z } from "@hono/zod-openapi";
import { MoneyJson } from "../lib/money-json.ts";

/** Basis points as a percentage, exactly: 150 → "1.50". */
export const percent = (basisPoints: number) =>
  `${Math.floor(basisPoints / 100)}.${String(basisPoints % 100).padStart(2, "0")}`;

/** One set of billing terms: saved by staff, or the install's defaults. */
export const BillingTermsJson = z
  .object({
    /** "2026-11"; null for the defaults from the env. */
    startsMonth: z.string().nullable(),
    model: z.enum(["flat", "percentage", "monthly_fee"]),
    freeUpTo: MoneyJson,
    /** Percentage plans: the fee on usage above the free limit, "1.50". */
    ratePercent: z.string().nullable(),
    /** Monthly-fee plans: the fee for each month over the limit. */
    monthlyFee: z.union([MoneyJson, z.null()]),
    basis: z.enum(["affiliate_revenue", "total_revenue", "mrr"]),
    priceId: z.string(),
    savedAt: z.iso.datetime().nullable(),
    /** The staff member's email; null for the defaults. */
    savedBy: z.string().nullable(),
  })
  .openapi("BillingTerms");

export function termsJson(
  terms: BillingTerms,
  saved: { startsMonth: string; savedAt: Date; savedBy: string | null } | null,
): z.infer<typeof BillingTermsJson> {
  const { plan } = terms;
  return {
    startsMonth: saved?.startsMonth ?? null,
    model: plan.model,
    freeUpTo: {
      amount: plan.freeUpTo.amount.toString(),
      currency: plan.freeUpTo.currency,
    },
    ratePercent: plan.model === "percentage" ? percent(plan.basisPoints) : null,
    monthlyFee:
      plan.model === "monthly_fee"
        ? { amount: plan.fee.amount.toString(), currency: plan.fee.currency }
        : null,
    basis: terms.basis,
    priceId: terms.priceId,
    savedAt: saved?.savedAt.toISOString() ?? null,
    savedBy: saved?.savedBy ?? null,
  };
}

/** What our staff see on the Billing terms page. */
export const StaffBillingJson = z
  .object({
    /** False until BILLING_WEBHOOK_SECRET is set: nothing can be billed. */
    enabled: z.boolean(),
    livemode: z.boolean(),
    /** "2026-10": the earliest month new terms can start. */
    thisMonth: z.string(),
    /** The terms this month is billed on, if any. */
    current: z.union([BillingTermsJson, z.null()]),
    /** The env's terms, used until staff save some. */
    defaults: z.union([BillingTermsJson, z.null()]),
    /** Every saved version, newest first. */
    saved: z.array(BillingTermsJson),
  })
  .openapi("StaffBilling");

/** New terms, as staff enter them. */
export const SaveBillingTermsJson = z
  .object({
    startsMonth: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "A month, 2026-11"),
    model: z.enum(["flat", "percentage", "monthly_fee"]),
    /** Dollars, like "10000" or "7500.50". */
    freeUpToUsd: z.string().regex(/^\d{1,9}(\.\d{1,2})?$/),
    /** Percentage plans only: "1" or "1.5", between 0.01 and 100. */
    ratePercent: z
      .string()
      .regex(/^\d{1,3}(\.\d{1,2})?$/)
      .nullable(),
    /** Monthly-fee plans only: dollars for each month over the limit, "49". */
    monthlyFeeUsd: z
      .string()
      .regex(/^\d{1,7}(\.\d{1,2})?$/)
      .nullish(),
    basis: z.enum(["affiliate_revenue", "total_revenue", "mrr"]),
    priceId: z.string().regex(/^price_\w+$/, "A Stripe price id, price_…"),
  })
  .openapi("SaveBillingTerms");
