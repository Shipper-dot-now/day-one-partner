import type { MigrationRawRow } from "@dop/db";
import { z } from "zod";
import { percentageBasisPoints, sourceId } from "./provider-shared.ts";
import type { SourceProgram } from "./types.ts";

// A Rewardful campaign and the destination rule it copies as, if any.

const campaign = z.object({
  id: sourceId,
  name: z.string(),
  url: z.string(),
  reward_type: z.string(),
  commission_percent: z.number().nullable().optional(),
  commission_amount_cents: z.number().int().safe().nullable().optional(),
  commission_amount_currency: z.string().nullable().optional(),
  max_commissions: z.number().int().nullable(),
  max_commission_period_months: z.number().int().nullable(),
  days_before_referrals_expire: z.number().int(),
  days_until_commissions_are_due: z.number().int(),
  parameter_type: z.string(),
  /** The Stripe coupon referred customers get (Rewardful.coupon). */
  stripe_coupon_id: z.string().nullish(),
  attribution: z.enum(["first_click", "last_click"]).optional(),
});
function campaignDuration(
  r: z.infer<typeof campaign>,
): "once" | "months" | "lifetime" {
  if (r.max_commissions === 1) return "once";
  return r.max_commission_period_months ? "months" : "lifetime";
}

/**
 * A cap on commissions per customer that a supported rule can't express.
 * Rewardful stops at whichever limit comes first, so with at most one
 * payment a month a cap of at least as many payments as months never binds:
 * "12 payments within 12 months" is "12 months".
 */
function unsupportedCap(r: z.infer<typeof campaign>): boolean {
  const cap = r.max_commissions;
  if (!cap || cap === 1) return false;
  const months = r.max_commission_period_months;
  return !months || cap < months;
}
export function program(row: MigrationRawRow): SourceProgram {
  const r = campaign.parse(row);
  const issues = [];
  if (!r.attribution)
    issues.push(
      "Rewardful does not expose whether this campaign credits the first or last click. Confirm it from the campaign's settings in Rewardful.",
    );
  if (r.parameter_type !== "query")
    issues.push(
      "This campaign uses fragment tracking, which needs a tracking integration change.",
    );
  if (unsupportedCap(r))
    issues.push(
      "This campaign limits the number of commissions per customer, which requires an equivalent supported reward rule.",
    );
  if (
    r.reward_type === "percent" &&
    percentageBasisPoints(r.commission_percent) === null
  )
    issues.push(
      "This campaign percentage cannot be represented exactly by a supported reward rule.",
    );
  if (!["percent", "amount"].includes(r.reward_type))
    issues.push("This campaign has a reward type that needs review.");
  return {
    kind: "program",
    id: r.id,
    name: r.name,
    websiteUrl: r.url,
    issues,
    rule: campaignRule(r, issues),
  };
}
function campaignRule(
  r: z.infer<typeof campaign>,
  issues: string[],
): SourceProgram["rule"] {
  const duration = campaignDuration(r);
  const basisPoints = percentageBasisPoints(r.commission_percent);
  const amount = r.commission_amount_cents?.toString() ?? null;
  if (issues.some((issue) => !issue.startsWith("Rewardful does not expose")))
    return null;
  return {
    commissionType: r.reward_type === "percent" ? "percentage" : "flat",
    basisPoints: r.reward_type === "percent" ? basisPoints : null,
    amount: r.reward_type === "amount" ? amount : null,
    currency:
      r.reward_type === "amount"
        ? (r.commission_amount_currency?.toUpperCase() ?? null)
        : null,
    duration,
    months: duration === "months" ? r.max_commission_period_months : null,
    cookieDays: r.days_before_referrals_expire,
    holdDays: r.days_until_commissions_are_due,
    attribution: r.attribution ?? null,
    customerCouponId: r.stripe_coupon_id || null,
  };
}
