import { type CommissionRule, money } from "@dop/core";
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
    signupUrl: new URL(
      `${pages.path}/${program.slug}`,
      pages.origin,
    ).toString(),
    createdAt: program.createdAt.toISOString(),
  };
}
