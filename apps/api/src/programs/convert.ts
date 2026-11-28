import { type CommissionRule, type Money, money } from "@dop/core";
import type { Program } from "@dop/db";
import { commissionRuleOf, commissionTiersOf } from "@dop/db";
import type { z } from "@hono/zod-openapi";
import type { SignupPages } from "../custom-domains/store.ts";
import type { CommissionRuleJson, ProgramJson } from "./json.ts";

type RuleJson = z.infer<typeof CommissionRuleJson>;

export function ruleFromJson({
  reward,
  duration,
  initialReward,
}: RuleJson): CommissionRule {
  return {
    reward:
      reward.type === "flat"
        ? {
            type: "flat",
            amount: money(BigInt(reward.amount.amount), reward.amount.currency),
          }
        : reward,
    duration,
    ...(initialReward ? { initialReward } : {}),
  };
}

export function ruleToJson({
  reward,
  duration,
  initialReward,
}: CommissionRule): RuleJson {
  return {
    reward:
      reward.type === "flat"
        ? {
            type: "flat",
            amount: {
              amount: reward.amount.amount.toString(),
              currency: reward.amount.currency,
            },
          }
        : reward,
    duration,
    ...(initialReward ? { initialReward } : {}),
  };
}

/** A money limit as the API takes it, as money; null for none. */
export function limitFromJson(
  limit: { amount: string; currency: string } | null,
): Money | null {
  return limit ? money(BigInt(limit.amount), limit.currency) : null;
}

/** A money limit's two columns as the API gives it; null for none. */
function limitToJson(amount: bigint | null, currency: string | null) {
  return amount === null || currency === null
    ? null
    : { amount: amount.toString(), currency };
}

export function programToJson(
  program: Program,
  pages: SignupPages,
): z.infer<typeof ProgramJson> {
  return {
    id: program.id,
    name: program.name,
    slug: program.slug,
    websiteUrl: program.websiteUrl,
    approval: program.approval,
    attribution: program.attribution,
    cookieDays: program.cookieDays,
    holdDays: program.holdDays,
    customerCouponId: program.customerCouponId,
    commission: ruleToJson(commissionRuleOf(program)),
    commissionTiers: commissionTiersOf(program),
    commissionEmails: program.commissionEmails,
    paidAdReferrals: program.paidAdReferrals,
    minimumPayout: limitToJson(
      program.minimumPayoutAmount,
      program.minimumPayoutCurrency,
    ),
    reviewAbove: limitToJson(
      program.reviewAboveAmount,
      program.reviewAboveCurrency,
    ),
    signupUrl: new URL(
      `${pages.path}/${program.slug}`,
      pages.origin,
    ).toString(),
    createdAt: program.createdAt.toISOString(),
  };
}
