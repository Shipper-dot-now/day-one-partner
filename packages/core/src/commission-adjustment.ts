import type { CommissionReview } from "./commission.ts";

/** Why a commission can't take a hand adjustment. */
export type AdjustmentProblem = "zero" | "rejected" | "below_zero";

/** Longest reason a company can give for an adjustment. */
export const ADJUSTMENT_REASON_MAX = 500;

/**
 * Whether a company may change a commission by `change` (signed, minor
 * units): never a rejected one, never by nothing, and never so far down
 * that what's left of it (earned, less refunds and disputes, plus earlier
 * adjustments) goes below zero.
 */
export function adjustmentProblem(input: {
  review: CommissionReview;
  /** What's left of the commission now: the sum of its ledger entries. */
  net: bigint;
  change: bigint;
}): AdjustmentProblem | null {
  if (input.change === 0n) return "zero";
  if (input.review === "rejected") return "rejected";
  if (input.net + input.change < 0n) return "below_zero";
  return null;
}

/**
 * The commission as the company has set it: what was earned plus every
 * hand adjustment. Refunds and disputes take back their share of this, so
 * a full refund takes back an adjusted commission entirely.
 */
export function adjustedCommission(input: {
  earned: bigint;
  adjustments: bigint;
}): bigint {
  const total = input.earned + input.adjustments;
  return total > 0n ? total : 0n;
}
