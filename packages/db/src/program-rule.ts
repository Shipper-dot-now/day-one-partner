import {
  type CommissionRule,
  type CommissionTier,
  commissionTierProblems,
  money,
} from "@dop/core";
import type { AffiliateCommissionRule } from "./schema/affiliate-commission-rules.ts";
import type { Program } from "./schema/affiliates.ts";

type RuleColumn =
  | "commissionType"
  | "commissionBasisPoints"
  | "commissionAmount"
  | "commissionCurrency"
  | "commissionDuration"
  | "commissionMonths"
  | "commissionInitialBasisPoints"
  | "commissionInitialPayments";

/** The columns a program or an affiliate's custom rate stores a rule in. */
export type CommissionColumns = Pick<Program, RuleColumn> &
  Pick<AffiliateCommissionRule, RuleColumn>;

/** A program's (or custom rate's) commission columns as the rule they encode. */
export function commissionRuleOf(program: CommissionColumns): CommissionRule {
  return {
    reward: rewardOf(program),
    duration: durationOf(program),
    ...(program.commissionInitialBasisPoints !== null &&
    program.commissionInitialPayments !== null
      ? {
          initialReward: {
            basisPoints: program.commissionInitialBasisPoints,
            payments: program.commissionInitialPayments,
          },
        }
      : {}),
  };
}

/** The columns that store a rule; the reverse of commissionRuleOf. */
export function commissionColumns(rule: CommissionRule): CommissionColumns {
  const { reward, duration } = rule;
  return {
    commissionType: reward.type,
    commissionBasisPoints:
      reward.type === "percentage" ? reward.basisPoints : null,
    commissionAmount: reward.type === "flat" ? reward.amount.amount : null,
    commissionCurrency: reward.type === "flat" ? reward.amount.currency : null,
    commissionDuration: duration.type,
    commissionMonths: duration.type === "months" ? duration.months : null,
    commissionInitialBasisPoints: rule.initialReward?.basisPoints ?? null,
    commissionInitialPayments: rule.initialReward?.payments ?? null,
  };
}

// The table's check constraints guarantee the columns each type needs, so a
// missing one means the row was written outside this code: fail loudly.
function rewardOf(program: CommissionColumns): CommissionRule["reward"] {
  const { commissionBasisPoints, commissionAmount, commissionCurrency } =
    program;
  if (program.commissionType === "percentage" && commissionBasisPoints) {
    return { type: "percentage", basisPoints: commissionBasisPoints };
  }
  if (
    program.commissionType === "flat" &&
    commissionAmount &&
    commissionCurrency
  ) {
    return {
      type: "flat",
      amount: money(commissionAmount, commissionCurrency),
    };
  }
  throw new Error("Stored commission rule has an incomplete reward");
}

function durationOf(program: CommissionColumns): CommissionRule["duration"] {
  if (program.commissionDuration !== "months") {
    return { type: program.commissionDuration };
  }
  if (!program.commissionMonths) {
    throw new Error("Stored commission rule has months without a count");
  }
  return { type: "months", months: program.commissionMonths };
}

function isTier(value: unknown): value is CommissionTier {
  if (typeof value !== "object" || value === null) return false;
  const { customers, basisPoints } = value as Record<string, unknown>;
  return typeof customers === "number" && typeof basisPoints === "number";
}

/**
 * A program's performance tiers, or null for none. Written only through
 * commissionTierProblems, so anything else means the row was edited
 * outside this code: fail loudly rather than pay a wrong rate.
 */
export function commissionTiersOf(
  program: Pick<Program, RuleColumn | "commissionTiers">,
): CommissionTier[] | null {
  const stored: unknown = program.commissionTiers;
  if (stored === null) return null;
  if (!Array.isArray(stored) || !stored.every(isTier)) {
    throw new Error("Stored commission tiers are malformed");
  }
  const tiers = stored.map(({ customers, basisPoints }) => ({
    customers,
    basisPoints,
  }));
  if (commissionTierProblems(commissionRuleOf(program), tiers).length > 0) {
    throw new Error("Stored commission tiers are invalid");
  }
  return tiers;
}
