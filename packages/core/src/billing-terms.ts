import type { BillingMonth, BillingPlan, UsageBasis } from "./billing.ts";

/**
 * What we charge workspaces from a given month: the plan, what usage is
 * measured on, and the Stripe price subscribers are on.
 */
export type BillingTerms = {
  plan: BillingPlan;
  basis: UsageBasis;
  priceId: string;
};

/** Terms saved by our staff, in force from the start of `startsMonth`. */
export type BillingTermsVersion = BillingTerms & {
  startsMonth: BillingMonth;
  createdAt: Date;
};

/**
 * The terms in force for a month: the saved terms with the latest start on
 * or before it (the newest save wins a tie), else the install's defaults.
 * A change starting later never touches an earlier month.
 */
export function termsForMonth(
  versions: readonly BillingTermsVersion[],
  month: BillingMonth,
  defaults: BillingTerms | null,
): BillingTerms | null {
  let found: BillingTermsVersion | null = null;
  for (const version of versions) {
    if (version.startsMonth > month) continue;
    if (
      !found ||
      version.startsMonth > found.startsMonth ||
      (version.startsMonth === found.startsMonth &&
        version.createdAt > found.createdAt)
    ) {
      found = version;
    }
  }
  if (!found) return defaults;
  return { plan: found.plan, basis: found.basis, priceId: found.priceId };
}

export type TermsChangeProblem = "month_passed" | "model_switch_this_month";

/**
 * Whether new terms may start in `startsMonth`. Past months are never
 * re-billed. A percentage plan's rate, limit or basis can change from this
 * month, since its fee is worked out after the month ends; switching
 * between flat and percentage waits for next month, so nobody pays a flat
 * price and a percentage for the same month.
 */
export function termsChangeProblem(input: {
  startsMonth: BillingMonth;
  thisMonth: BillingMonth;
  current: BillingTerms | null;
  next: BillingTerms;
}): TermsChangeProblem | null {
  if (input.startsMonth < input.thisMonth) return "month_passed";
  if (
    input.startsMonth === input.thisMonth &&
    input.current &&
    input.current.plan.model !== input.next.plan.model
  ) {
    return "model_switch_this_month";
  }
  return null;
}
