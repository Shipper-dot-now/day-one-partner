import type { CommissionDuration, CommissionRule } from "./commission-rule.ts";
import { applyRate, type Money, money, share } from "./money.ts";

/**
 * The part of a payment that earns commission: what the customer actually
 * paid, minus its share of tax. Discounts are already out of the invoice
 * total; a partly paid invoice counts in proportion.
 */
export function commissionableAmount(input: {
  paid: Money;
  /** The invoice total, including tax. */
  total: bigint;
  /** The same total without tax. */
  totalExcludingTax: bigint;
}): Money {
  const { paid, total, totalExcludingTax } = input;
  if (paid.amount <= 0n || total <= 0n) return money(0n, paid.currency);
  if (paid.amount >= total) return money(totalExcludingTax, paid.currency);
  return share(paid, totalExcludingTax, total);
}

/** What earlier payments by the same referred customer already earned. */
export type ReferralHistory = {
  /** When the customer's first commissioned payment was made, if any. */
  firstPaidAt: Date | null;
  /** How many of their payments have earned commission so far. */
  commissioned: number;
  /** Verified successful positive payments before this payment.
   * Includes payments whose commission was rejected or refunded. Never infer
   * this value from the number of commissions that happened to be processed.
   */
  payments?: number;
};

/** Adds whole calendar months in UTC, clamping to the month's last day. */
export function addMonths(date: Date, months: number): Date {
  const result = new Date(date);
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

function withinDuration(
  duration: CommissionDuration,
  history: ReferralHistory,
  paidAt: Date,
): boolean {
  if (duration.type === "lifetime") return true;
  if (duration.type === "once") return history.commissioned === 0;
  if (!history.firstPaidAt) return true;
  return paidAt < addMonths(history.firstPaidAt, duration.months);
}

/**
 * Whether a payment comes too late to earn, once the customer's first
 * commissioned payment turns out to be the one made at `firstPaidAt`: how a
 * commission earned out of order is found when an earlier payment arrives.
 */
export function pastDuration(
  duration: CommissionDuration,
  { firstPaidAt, paidAt }: { firstPaidAt: Date; paidAt: Date },
): boolean {
  return !withinDuration(
    duration,
    { firstPaidAt, commissioned: paidAt > firstPaidAt ? 1 : 0 },
    paidAt,
  );
}

/**
 * The commission a referred customer's payment earns, or null when it earns
 * nothing: nothing was paid (a trial, a fully credited invoice) or the
 * program's duration has run out for this customer.
 */
export function commissionFor(input: {
  rule: CommissionRule;
  base: Money;
  paidAt: Date;
  history: ReferralHistory;
}): Money | null {
  const { rule, base, paidAt, history } = input;
  if (base.amount <= 0n) return null;
  if (!withinDuration(rule.duration, history, paidAt)) return null;
  const earned =
    rule.reward.type === "percentage"
      ? applyRate(base, paymentRate(rule, history))
      : rule.reward.amount;
  return earned.amount > 0n ? earned : null;
}

function paymentRate(rule: CommissionRule, history: ReferralHistory): number {
  if (rule.reward.type !== "percentage") {
    throw new Error("A payment rate requires a percentage reward");
  }
  if (!rule.initialReward) return rule.reward.basisPoints;
  const count = history.payments;
  if (count === undefined || !Number.isSafeInteger(count) || count < 0) {
    throw new Error("Verified payment history is required for initial rates");
  }
  return count < rule.initialReward.payments
    ? rule.initialReward.basisPoints
    : rule.reward.basisPoints;
}

/**
 * How much of a commission a refund (or dispute) takes back. Refunds are
 * measured against what the customer paid, and the running total is kept
 * exact: refunding everything reverses the commission to the last cent,
 * however many partial refunds it took.
 */
export function reversalFor(input: {
  commission: Money;
  /** What the customer paid for the payment, including tax. */
  paid: bigint;
  /** Refunded before this refund, and what that already reversed. */
  refundedBefore: bigint;
  reversedBefore: bigint;
  refundedNow: bigint;
}): Money {
  const { commission, paid } = input;
  if (paid <= 0n) return money(0n, commission.currency);
  const refunded = input.refundedBefore + input.refundedNow;
  const target =
    refunded >= paid ? commission : share(commission, refunded, paid);
  const owed = target.amount - input.reversedBefore;
  return money(owed > 0n ? owed : 0n, commission.currency);
}

export type CommissionReview = "clear" | "held" | "rejected";

export type CommissionStatus =
  | "pending"
  | "due"
  | "held"
  | "rejected"
  | "reversed";

const DAY_MS = 24 * 60 * 60 * 1000;

/** When a commission stops being refundable and becomes due. */
export function dueAt(paidAt: Date, holdDays: number): Date {
  return new Date(paidAt.getTime() + holdDays * DAY_MS);
}

/**
 * A commission's status, worked out from its facts rather than stored, so
 * there's no job that has to run on time to move it along: held or rejected
 * after review, reversed once refunds took it all back, otherwise pending
 * until the hold period ends and due after.
 */
export function commissionStatus(input: {
  review: CommissionReview;
  /** What's left after reversals, in minor units. */
  net: bigint;
  dueAt: Date;
  now: Date;
}): CommissionStatus {
  if (input.review !== "clear") return input.review;
  if (input.net <= 0n) return "reversed";
  return input.now < input.dueAt ? "pending" : "due";
}

export type { CommissionRule };
