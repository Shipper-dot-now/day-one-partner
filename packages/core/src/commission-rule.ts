import type { Money } from "./money.ts";

/** What an affiliate earns on each commissionable payment. */
export type CommissionReward =
  | { type: "percentage"; basisPoints: number }
  | { type: "flat"; amount: Money };

/** Which of a referred customer's payments earn commission. */
export type CommissionDuration =
  | { type: "once" }
  | { type: "months"; months: number }
  | { type: "lifetime" };

export type CommissionRule = {
  reward: CommissionReward;
  duration: CommissionDuration;
  /** A percentage for the first N successful positive payments, including
   * sales outside this reward's eligibility rules and refunded sales.
   */
  initialReward?: { basisPoints: number; payments: number };
};

const MAX_BASIS_POINTS = 10_000;
const MAX_MONTHS = 120;

/** Why the rule can't be used, or an empty list when it's valid. */
export function commissionRuleProblems(rule: CommissionRule): string[] {
  const problems: string[] = [];
  const { reward, duration } = rule;
  if (rule.initialReward) {
    problems.push(...initialRewardProblems(rule));
  }
  if (
    reward.type === "percentage" &&
    !isIntegerBetween(reward.basisPoints, 1, MAX_BASIS_POINTS)
  ) {
    problems.push("The percentage must be between 0.01% and 100%.");
  }
  if (reward.type === "flat" && reward.amount.amount <= 0n) {
    problems.push("The flat amount must be more than zero.");
  }
  if (
    duration.type === "months" &&
    !isIntegerBetween(duration.months, 1, MAX_MONTHS)
  ) {
    problems.push(`Recurring commissions last 1 to ${MAX_MONTHS} months.`);
  }
  return problems;
}

function initialRewardProblems(rule: CommissionRule): string[] {
  const initial = rule.initialReward;
  if (!initial) return [];
  const problems: string[] = [];
  if (rule.reward.type !== "percentage" || rule.duration.type === "once") {
    problems.push("Initial rates require recurring percentage commissions.");
  }
  if (!isIntegerBetween(initial.basisPoints, 1, MAX_BASIS_POINTS)) {
    problems.push("The initial percentage must be between 0.01% and 100%.");
  }
  if (!isIntegerBetween(initial.payments, 1, 10_000)) {
    problems.push("The initial rate lasts 1 to 10000 successful payments.");
  }
  return problems;
}

function isIntegerBetween(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}
