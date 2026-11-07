import {
  type CommissionRule,
  type CommissionTier,
  tieredRule,
} from "@dop/core";
import {
  type Affiliate,
  type Executor,
  type Program,
  payingCustomerCounts,
  type Referral,
} from "@dop/db";
import { ruleFor } from "./affiliate-rule.ts";

/** The performance tier a commission was earned at, and why. */
export type AppliedTier = CommissionTier & {
  /** The affiliate's paying customers, this payment's customer included. */
  payingCustomers: number;
  /** The program's base percentage the tier replaced. */
  baseBasisPoints: number;
};

/** The rule a payment earns under, after performance tiers. */
export type EarningRule = { rule: CommissionRule; tier: AppliedTier | null };

/**
 * The rule a referred customer's payment earns under: the affiliate's
 * custom rate, else their program's rule with the performance tier they've
 * reached. Paying customers are counted in the caller's transaction, which
 * holds the workspace's money lock, so concurrent payments see one count.
 */
export async function earningRule(
  db: Executor,
  input: {
    owner: { affiliate: Affiliate; program: Program };
    referral: Referral;
  },
): Promise<EarningRule> {
  const { owner, referral } = input;
  const { rule, tiers } = await ruleFor(db, owner);
  if (!tiers || rule.reward.type !== "percentage") return { rule, tier: null };
  const counts = await payingCustomerCounts(db, {
    affiliateIds: [owner.affiliate.id],
    livemode: referral.livemode,
    including: referral.id,
  });
  const payingCustomers = counts.get(owner.affiliate.id) ?? 0;
  const applied = tieredRule(rule, { tiers, payingCustomers });
  if (!applied.tier) return { rule, tier: null };
  return {
    rule: applied.rule,
    tier: {
      ...applied.tier,
      payingCustomers,
      baseBasisPoints: rule.reward.basisPoints,
    },
  };
}

/**
 * The rule as plain JSON (bigints as strings), kept with the commission:
 * the percentage actually applied, and the tier that set it if any.
 */
export function ruleSnapshot({ rule, tier }: EarningRule) {
  return {
    reward:
      rule.reward.type === "flat"
        ? {
            type: "flat",
            amount: rule.reward.amount.amount.toString(),
            currency: rule.reward.amount.currency,
          }
        : rule.reward,
    duration: rule.duration,
    ...(rule.initialReward ? { initialReward: rule.initialReward } : {}),
    ...(tier ? { tier } : {}),
  };
}
