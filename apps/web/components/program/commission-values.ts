import type { Schemas } from "@dop/api-client";
import { money, parseMoney, toDecimalString } from "@dop/core";
import { z } from "zod";
import { basisPointsToPercent, percentToBasisPoints } from "@/lib/commission";

type Rule = Schemas["CommissionRule"];

/** A commission rule's fields, as the strings people type. */
export type CommissionFormValues = {
  rewardType: "percentage" | "flat";
  percent: string;
  flatAmount: string;
  currency: string;
  duration: "once" | "months" | "lifetime";
  months: string;
  initialRate: "none" | "payments";
  initialPercent: string;
  initialPayments: string;
};

export const emptyCommission: CommissionFormValues = {
  rewardType: "percentage",
  percent: "20",
  flatAmount: "",
  currency: "USD",
  duration: "months",
  months: "12",
  initialRate: "none",
  initialPercent: "50",
  initialPayments: "1",
};

/** Maps each commission field to the same-named field of a form. */
export const commissionFieldNames = {
  rewardType: "rewardType",
  percent: "percent",
  flatAmount: "flatAmount",
  currency: "currency",
  duration: "duration",
  months: "months",
  initialRate: "initialRate",
  initialPercent: "initialPercent",
  initialPayments: "initialPayments",
} as const;

/** The commission fields' own checks; the rule as a whole is checked below. */
export const commissionShape = {
  rewardType: z.enum(["percentage", "flat"]),
  percent: z.string(),
  flatAmount: z.string(),
  currency: z.string().regex(/^[A-Z]{3}$/, "A 3-letter code, like USD."),
  duration: z.enum(["once", "months", "lifetime"]),
  months: z.string(),
  initialRate: z.enum(["none", "payments"]),
  initialPercent: z.string(),
  initialPayments: z.string(),
};

function flatMoney(values: CommissionFormValues) {
  try {
    return parseMoney(values.flatAmount, values.currency);
  } catch {
    return null;
  }
}

/** Checks what the API checks, so mistakes show beside the field. */
export function validateCommission(
  values: CommissionFormValues,
  ctx: z.RefinementCtx,
) {
  const bps = percentToBasisPoints(values.percent);
  validateInitialRate(values, ctx);
  if (values.rewardType === "percentage" && (!bps || bps > 10_000)) {
    ctx.addIssue({
      code: "custom",
      path: ["percent"],
      message: "Between 0.01 and 100.",
    });
  }
  const flat = flatMoney(values);
  if (values.rewardType === "flat" && (!flat || flat.amount <= 0n)) {
    ctx.addIssue({
      code: "custom",
      path: ["flatAmount"],
      message: "Enter an amount, like 50 or 49.99.",
    });
  }
  const months = Number(values.months);
  const validMonths =
    /^\d+$/.test(values.months) && months >= 1 && months <= 120;
  if (values.duration === "months" && !validMonths) {
    ctx.addIssue({
      code: "custom",
      path: ["months"],
      message: "Between 1 and 120 months.",
    });
  }
}

function validateInitialRate(
  values: CommissionFormValues,
  ctx: z.RefinementCtx,
) {
  if (values.initialRate === "none") return;
  if (values.rewardType !== "percentage" || values.duration === "once") {
    ctx.addIssue({
      code: "custom",
      path: ["initialRate"],
      message:
        "Choose recurring percentage commissions to use an initial rate.",
    });
  }
  const bps = percentToBasisPoints(values.initialPercent);
  if (!bps || bps > 10_000) {
    ctx.addIssue({
      code: "custom",
      path: ["initialPercent"],
      message: "Between 0.01 and 100.",
    });
  }
  const count = Number(values.initialPayments);
  if (!/^\d+$/.test(values.initialPayments) || count < 1 || count > 10_000) {
    ctx.addIssue({
      code: "custom",
      path: ["initialPayments"],
      message: "Between 1 and 10000 successful payments.",
    });
  }
}

/** A custom rate form's schema: just the commission fields. */
export const commissionFormSchema = z
  .object(commissionShape)
  .superRefine(validateCommission);

/** The API's rule for validated form values. */
export function commissionOf(values: CommissionFormValues): Rule {
  const flat = flatMoney(values);
  const reward: Rule["reward"] =
    values.rewardType === "flat" && flat
      ? {
          type: "flat",
          amount: { amount: flat.amount.toString(), currency: flat.currency },
        }
      : {
          type: "percentage",
          basisPoints: percentToBasisPoints(values.percent) ?? 0,
        };
  const duration: Rule["duration"] =
    values.duration === "months"
      ? { type: "months", months: Number(values.months) }
      : { type: values.duration };
  return {
    reward,
    duration,
    ...(values.initialRate === "payments"
      ? {
          initialReward: {
            basisPoints: percentToBasisPoints(values.initialPercent) ?? 0,
            payments: Number(values.initialPayments),
          },
        }
      : {}),
  };
}

/** A rule as form values, for editing it. */
export function commissionFormValues(rule: Rule): CommissionFormValues {
  const { reward, duration, initialReward } = rule;
  return {
    ...emptyCommission,
    rewardType: reward.type,
    percent:
      reward.type === "percentage"
        ? basisPointsToPercent(reward.basisPoints)
        : emptyCommission.percent,
    ...(reward.type === "flat"
      ? {
          flatAmount: toMajorUnits(reward.amount),
          currency: reward.amount.currency,
        }
      : {}),
    duration: duration.type,
    months: duration.type === "months" ? String(duration.months) : "12",
    initialRate: initialReward ? "payments" : "none",
    initialPercent: initialReward
      ? basisPointsToPercent(initialReward.basisPoints)
      : emptyCommission.initialPercent,
    initialPayments: initialReward
      ? String(initialReward.payments)
      : emptyCommission.initialPayments,
  };
}

function toMajorUnits({ amount, currency }: Schemas["Money"]): string {
  return toDecimalString(money(BigInt(amount), currency));
}
