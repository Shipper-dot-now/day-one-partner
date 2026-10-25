import type { Schemas } from "@dop/api-client";
import { formatMoney } from "./money";

type Rule = Schemas["CommissionRule"];

const PERCENT = /^(\d{1,3})(?:\.(\d{1,2}))?$/;

/** "20" or "12.5" (percent) to basis points, exactly; null if it isn't one. */
export function percentToBasisPoints(input: string): number | null {
  const match = PERCENT.exec(input.trim());
  if (!match) return null;
  const [, whole = "0", fraction = ""] = match;
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

/** Basis points as a percent without float rounding: 1250 → "12.5". */
export function basisPointsToPercent(basisPoints: number): string {
  const whole = Math.trunc(basisPoints / 100);
  const fraction = (basisPoints % 100).toString().padStart(2, "0");
  return fraction === "00"
    ? `${whole}`
    : `${whole}.${fraction.replace(/0$/, "")}`;
}

function reward(rule: Rule): string {
  return rule.reward.type === "percentage"
    ? `${basisPointsToPercent(rule.reward.basisPoints)}%`
    : formatMoney(rule.reward.amount);
}

/** The rule in a sentence, as affiliates and companies see it. */
export function describeCommission(rule: Rule): string {
  if (rule.initialReward) return describeInitialCommission(rule);
  const { duration } = rule;
  if (duration.type === "once") return `${reward(rule)} of the first payment`;
  if (duration.type === "lifetime") {
    return `${reward(rule)} of every payment, for as long as the customer pays`;
  }
  const months = duration.months === 1 ? "month" : `${duration.months} months`;
  return `${reward(rule)} of every payment for ${months}`;
}

function describeInitialCommission(rule: Rule): string {
  const initial = rule.initialReward;
  if (!initial) return describeCommission(rule);
  const count =
    initial.payments === 1 ? "payment" : `${initial.payments} payments`;
  const beginning = `${basisPointsToPercent(initial.basisPoints)}% of the first ${count}, then ${reward(rule)} of each later payment`;
  if (rule.duration.type !== "months") return beginning;
  const months =
    rule.duration.months === 1 ? "month" : `${rule.duration.months} months`;
  return `${beginning}, for ${months} from the first payment`;
}
