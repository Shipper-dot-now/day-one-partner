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
};

const MAX_BASIS_POINTS = 10_000;
const MAX_MONTHS = 120;

/** Why the rule can't be used, or an empty list when it's valid. */
export function commissionRuleProblems(rule: CommissionRule): string[] {
  const problems: string[] = [];
  const { reward, duration } = rule;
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

function isIntegerBetween(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}
