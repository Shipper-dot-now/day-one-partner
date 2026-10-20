import { applyRate, type Money, money, subtract } from "./money.ts";

/** What a workspace's usage is measured on. */
export const USAGE_BASES = ["affiliate_revenue", "total_revenue"] as const;
export type UsageBasis = (typeof USAGE_BASES)[number];

/**
 * How we charge a workspace once its monthly usage passes the free limit:
 * a flat subscription price (charged by Stripe), or a percentage of the
 * usage above the limit (added to its invoice by us).
 */
export type BillingPlan =
  | { model: "flat"; freeUpTo: Money }
  | { model: "percentage"; freeUpTo: Money; basisPoints: number };

/** A calendar month in UTC, "2026-10". */
export type BillingMonth = `${number}-${number}`;

export function billingMonth(date: Date): BillingMonth {
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${date.getUTCFullYear()}-${month}` as BillingMonth;
}

/** The month before, "2026-01" → "2025-12". */
export function previousMonth(month: BillingMonth): BillingMonth {
  const { start } = monthBounds(month);
  return billingMonth(new Date(start.getTime() - 1));
}

/** The month's first instant and the next month's first instant, in UTC. */
export function monthBounds(month: BillingMonth): { start: Date; end: Date } {
  const [year, number] = month.split("-").map(Number);
  if (!year || !number || number < 1 || number > 12) {
    throw new RangeError(`"${month}" isn't a month like 2026-10`);
  }
  return {
    start: new Date(Date.UTC(year, number - 1, 1)),
    end: new Date(Date.UTC(year, number, 1)),
  };
}

/** Whether the month's usage went past what's free. */
export function isOverLimit(plan: BillingPlan, usage: Money): boolean {
  return usage.amount > plan.freeUpTo.amount;
}

/**
 * What we add to the month's invoice: for percentage plans, the rate on
 * usage above the free limit; nothing for flat plans, whose price Stripe
 * charges by itself. Rounded half away from zero, like commissions.
 */
export function monthlyFee(plan: BillingPlan, usage: Money): Money {
  const zero = money(0n, plan.freeUpTo.currency);
  if (plan.model === "flat" || !isOverLimit(plan, usage)) return zero;
  return applyRate(subtract(usage, plan.freeUpTo), plan.basisPoints);
}
