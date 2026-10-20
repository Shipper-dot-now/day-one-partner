import { type CommissionRule, money } from "@dop/core";
import type { Program } from "./schema/affiliates.ts";

type CommissionColumns = Pick<
  Program,
  | "commissionType"
  | "commissionBasisPoints"
  | "commissionAmount"
  | "commissionCurrency"
  | "commissionDuration"
  | "commissionMonths"
>;

/** A program row's commission columns as the rule they encode. */
export function commissionRuleOf(program: CommissionColumns): CommissionRule {
  return { reward: rewardOf(program), duration: durationOf(program) };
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
  throw new Error("Program has an incomplete commission reward");
}

function durationOf(program: CommissionColumns): CommissionRule["duration"] {
  if (program.commissionDuration !== "months") {
    return { type: program.commissionDuration };
  }
  if (!program.commissionMonths) {
    throw new Error("Program has a monthly duration without months");
  }
  return { type: "months", months: program.commissionMonths };
}
