import type { CommissionRule } from "./commission-rule.ts";

/**
 * A performance tier: once an affiliate has brought `customers` paying
 * customers, their percentage commissions earn `basisPoints` instead of the
 * program's base rate.
 */
export type CommissionTier = { customers: number; basisPoints: number };

export const MAX_COMMISSION_TIERS = 10;
export const MAX_TIER_CUSTOMERS = 1_000_000;

function isIntegerBetween(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

function tierValueProblems(tiers: readonly CommissionTier[]): string[] {
  const problems = new Set<string>();
  tiers.forEach((tier, index) => {
    if (!isIntegerBetween(tier.customers, 1, MAX_TIER_CUSTOMERS)) {
      problems.add(
        `A tier starts at 1 to ${MAX_TIER_CUSTOMERS} paying customers.`,
      );
    }
    if (!isIntegerBetween(tier.basisPoints, 1, 10_000)) {
      problems.add("A tier's percentage must be between 0.01% and 100%.");
    }
    const previous = tiers[index - 1];
    if (previous && tier.customers <= previous.customers) {
      problems.add(
        "List tiers from fewest paying customers to most, each at a different number.",
      );
    }
  });
  return [...problems];
}

/**
 * Why a program's performance tiers can't be used with its rule, or an
 * empty list when they can (or there are none: null).
 */
export function commissionTierProblems(
  rule: CommissionRule,
  tiers: readonly CommissionTier[] | null,
): string[] {
  if (tiers === null) return [];
  const problems: string[] = [];
  if (rule.reward.type !== "percentage") {
    problems.push("Performance tiers require a percentage commission.");
  }
  if (tiers.length < 1 || tiers.length > MAX_COMMISSION_TIERS) {
    problems.push(`A program has 1 to ${MAX_COMMISSION_TIERS} tiers.`);
  }
  return [...problems, ...tierValueProblems(tiers)];
}

/**
 * The tier an affiliate with this many paying customers has reached: the
 * highest one they've passed, or null below the first. Tiers are in
 * ascending order of customers (see commissionTierProblems).
 */
export function tierFor(
  tiers: readonly CommissionTier[],
  payingCustomers: number,
): CommissionTier | null {
  let reached: CommissionTier | null = null;
  for (const tier of tiers) {
    if (tier.customers > payingCustomers) break;
    reached = tier;
  }
  return reached;
}

/**
 * The rule an affiliate earns under once tiers apply: the program's rule
 * with the reached tier's percentage in place of the base one. An initial
 * rate is kept, so it still decides each customer's first payments.
 */
export function tieredRule(
  rule: CommissionRule,
  input: { tiers: readonly CommissionTier[] | null; payingCustomers: number },
): { rule: CommissionRule; tier: CommissionTier | null } {
  if (!input.tiers || rule.reward.type !== "percentage") {
    return { rule, tier: null };
  }
  const tier = tierFor(input.tiers, input.payingCustomers);
  if (!tier) return { rule, tier: null };
  return {
    rule: {
      ...rule,
      reward: { type: "percentage", basisPoints: tier.basisPoints },
    },
    tier,
  };
}
