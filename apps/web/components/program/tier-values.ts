import type { Schemas } from "@dop/api-client";
import { z } from "zod";
import { basisPointsToPercent, percentToBasisPoints } from "@/lib/commission";

type Tier = Schemas["CommissionTier"];

/** One performance tier's fields, as the strings people type. */
export type TierFormValues = { customers: string; percent: string };

export const MAX_TIERS = 10;
const MAX_CUSTOMERS = 1_000_000;

export const tierShape = {
  tiers: z.array(z.object({ customers: z.string(), percent: z.string() })),
};

/** A new row: one more customer, and five points more, than the last. */
export function nextTier(tiers: readonly TierFormValues[]): TierFormValues {
  const last = tiers.at(-1);
  const customers = last ? Number(last.customers) : Number.NaN;
  const bps = last ? percentToBasisPoints(last.percent) : null;
  return {
    customers: Number.isInteger(customers) ? String(customers + 5) : "10",
    percent: bps ? basisPointsToPercent(Math.min(bps + 500, 10_000)) : "25",
  };
}

function wholeCustomers(value: string): number | null {
  const count = Number(value);
  return /^\d+$/.test(value) && count >= 1 && count <= MAX_CUSTOMERS
    ? count
    : null;
}

/**
 * Checks what the API checks, so mistakes show beside the row. Tiers only
 * apply to percentage commissions; the form ignores them otherwise.
 */
export function validateTiers(
  values: { rewardType: string; tiers: TierFormValues[] },
  ctx: z.RefinementCtx,
) {
  if (values.rewardType !== "percentage") return;
  let previous = 0;
  values.tiers.forEach((tier, index) => {
    const customers = wholeCustomers(tier.customers);
    if (customers === null) {
      ctx.addIssue({
        code: "custom",
        path: ["tiers", index, "customers"],
        message: `A whole number from 1 to ${MAX_CUSTOMERS}.`,
      });
    } else if (customers <= previous) {
      ctx.addIssue({
        code: "custom",
        path: ["tiers", index, "customers"],
        message: "More customers than the tier above.",
      });
    }
    previous = customers ?? previous;
    const bps = percentToBasisPoints(tier.percent);
    if (!bps || bps > 10_000) {
      ctx.addIssue({
        code: "custom",
        path: ["tiers", index, "percent"],
        message: "Between 0.01 and 100.",
      });
    }
  });
}

/** The API's tiers for validated form values; null for none. */
export function tiersOf(values: {
  rewardType: string;
  tiers: TierFormValues[];
}): Tier[] | null {
  if (values.rewardType !== "percentage" || values.tiers.length === 0) {
    return null;
  }
  return values.tiers.map((tier) => ({
    customers: Number(tier.customers),
    basisPoints: percentToBasisPoints(tier.percent) ?? 0,
  }));
}

/** Stored tiers as form rows. */
export function tierFormValues(tiers: Tier[] | null): TierFormValues[] {
  return (tiers ?? []).map((tier) => ({
    customers: String(tier.customers),
    percent: basisPointsToPercent(tier.basisPoints),
  }));
}
