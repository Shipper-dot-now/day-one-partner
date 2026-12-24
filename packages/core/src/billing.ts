import { applyRate, type Money, money, subtract } from "./money.ts";

/**
 * What a workspace's usage is measured on. Revenue bases bill a month on
 * that month's own revenue; "mrr" bills it on the company's monthly
 * recurring revenue as the month before closed (see billing-mrr.ts).
 */
export const USAGE_BASES = [
  "affiliate_revenue",
  "total_revenue",
  "mrr",
] as const;
export type UsageBasis = (typeof USAGE_BASES)[number];

/**
 * How we charge a workspace once its monthly usage passes the free limit:
 * - flat: a subscription price, charged by Stripe every month from then on;
 * - percentage: a percentage of each month's usage above the limit;
 * - monthly_fee: a fixed fee for each month over the limit, nothing for a
 *   month under it.
 * Percentage and monthly-fee plans subscribe at $0, which keeps the card on
 * file. We add a percentage fee to the next invoice after the month ends;
 * a monthly fee is charged on its own invoice. Neither is charged before
 * the owner was emailed about it (FEE_NOTICE_DAYS).
 */
export type BillingPlan =
  | { model: "flat"; freeUpTo: Money }
  | { model: "percentage"; freeUpTo: Money; basisPoints: number }
  | { model: "monthly_fee"; freeUpTo: Money; fee: Money };

/** Whether we add the plan's fee to the next invoice after each month. */
export const chargedAfterMonth = (plan: BillingPlan): boolean =>
  plan.model === "percentage";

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
 * What we add to the month's invoice once its usage passed the free limit:
 * the plan's fixed fee, or the rate on usage above the limit (rounded half
 * away from zero, like commissions). Nothing for flat plans, whose price
 * Stripe charges by itself, nor for a month under the limit.
 */
export function monthlyFee(plan: BillingPlan, usage: Money): Money {
  const zero = money(0n, plan.freeUpTo.currency);
  if (plan.model === "flat" || !isOverLimit(plan, usage)) return zero;
  if (plan.model === "monthly_fee") return plan.fee;
  return applyRate(subtract(usage, plan.freeUpTo), plan.basisPoints);
}
