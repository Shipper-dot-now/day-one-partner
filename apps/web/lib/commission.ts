import type { Schemas } from "@dop/api-client";
import { formatMoney } from "./money";

type Rule = Schemas["CommissionRule"];
type Tier = Schemas["CommissionTier"];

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
  const qualifier = rule.duration.type === "months" ? "successful " : "";
  const count =
    initial.payments === 1
      ? `${qualifier}payment`
      : `${initial.payments} ${qualifier}payments`;
  const beginning = `${basisPointsToPercent(initial.basisPoints)}% of the first ${count}, then ${reward(rule)} of each later payment`;
  if (rule.duration.type !== "months") return beginning;
  const months =
    rule.duration.months === 1 ? "one month" : `${rule.duration.months} months`;
  return `${beginning}, for ${months} from the first payment that earns commission`;
}

const customers = (count: number) =>
  count === 1
    ? "1 paying customer"
    : `${count.toLocaleString()} paying customers`;

/** "Performance tiers: 25% from 5 paying customers, 30% from 20". */
export function describeTiers(tiers: readonly Tier[]): string {
  const steps = tiers.map(
    (tier, index) =>
      `${basisPointsToPercent(tier.basisPoints)}% from ${
        index === 0
          ? customers(tier.customers)
          : tier.customers.toLocaleString()
      }`,
  );
  return `Performance tiers: ${steps.join(", ")}`;
}

/**
 * Where an affiliate stands against the tiers: "You have 6 paying
 * customers, so your rate is 25%" or "...; 4 more to reach 30%".
 */
export function tierProgress(
  tiers: readonly Tier[],
  payingCustomers: number,
): string {
  const reached = tiers.filter((tier) => tier.customers <= payingCustomers);
  const next = tiers.find((tier) => tier.customers > payingCustomers);
  const have = `You have ${customers(payingCustomers)}`;
  const current = reached.at(-1);
  const now = current
    ? `, so your rate is ${basisPointsToPercent(current.basisPoints)}%`
    : "";
  if (!next) return `${have}${now}`;
  const more = next.customers - payingCustomers;
  return `${have}${now}; ${more.toLocaleString()} more to reach ${basisPointsToPercent(next.basisPoints)}%`;
}
