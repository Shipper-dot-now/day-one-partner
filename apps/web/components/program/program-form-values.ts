import type { Schemas } from "@dop/api-client";
import { money, parseMoney, toDecimalString } from "@dop/core";
import { z } from "zod";
import { basisPointsToPercent, percentToBasisPoints } from "@/lib/commission";

/** The program form's fields, as the strings people type. */
export type ProgramFormValues = {
  name: string;
  slug: string;
  websiteUrl: string;
  approval: "auto" | "manual";
  attribution: "last_click" | "first_click";
  rewardType: "percentage" | "flat";
  percent: string;
  flatAmount: string;
  currency: string;
  duration: "once" | "months" | "lifetime";
  months: string;
  cookieDays: string;
  holdDays: string;
  initialRate: "none" | "payments";
  initialPercent: string;
  initialPayments: string;
  /** A Stripe coupon ID referred customers get; empty for none. */
  customerCouponId: string;
  /** Whether affiliates are emailed when they earn. */
  commissionEmails: "on" | "off";
};

export const emptyProgram: ProgramFormValues = {
  name: "",
  slug: "",
  websiteUrl: "https://",
  approval: "manual",
  attribution: "last_click",
  rewardType: "percentage",
  percent: "20",
  flatAmount: "",
  currency: "USD",
  duration: "months",
  months: "12",
  cookieDays: "60",
  holdDays: "30",
  initialRate: "none",
  initialPercent: "50",
  initialPayments: "1",
  customerCouponId: "",
  commissionEmails: "on",
};

function flatMoney(values: ProgramFormValues) {
  try {
    return parseMoney(values.flatAmount, values.currency);
  } catch {
    return null;
  }
}

const wholeDays = (min: number) =>
  z
    .string()
    .regex(/^\d{1,3}$/, "Enter a whole number of days.")
    .refine((v) => Number(v) >= min && Number(v) <= 365, {
      message: `Between ${min} and 365 days.`,
    });

/** Checks what the API checks, so mistakes show beside the field. */
export const programFormSchema = z
  .object({
    name: z.string().trim().min(1, "Name the program.").max(100),
    slug: z
      .string()
      .regex(
        /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
        "Lowercase letters, numbers and dashes.",
      )
      .min(3, "At least 3 characters.")
      .max(48),
    websiteUrl: z.url({
      protocol: /^https?$/,
      error: "Enter your site's address, like https://acme.com.",
    }),
    approval: z.enum(["auto", "manual"]),
    attribution: z.enum(["last_click", "first_click"]),
    rewardType: z.enum(["percentage", "flat"]),
    percent: z.string(),
    flatAmount: z.string(),
    currency: z.string().regex(/^[A-Z]{3}$/, "A 3-letter code, like USD."),
    duration: z.enum(["once", "months", "lifetime"]),
    months: z.string(),
    cookieDays: wholeDays(1),
    holdDays: wholeDays(0),
    customerCouponId: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]{0,255}$/, "A Stripe coupon ID, like SUMMER20."),
    initialRate: z.enum(["none", "payments"]),
    initialPercent: z.string(),
    initialPayments: z.string(),
    commissionEmails: z.enum(["on", "off"]),
  })
  .superRefine((values, ctx) => {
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
  });

function validateInitialRate(values: ProgramFormValues, ctx: z.RefinementCtx) {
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

function commissionOf(values: ProgramFormValues): Schemas["CommissionRule"] {
  const flat = flatMoney(values);
  const reward: Schemas["CommissionRule"]["reward"] =
    values.rewardType === "flat" && flat
      ? {
          type: "flat",
          amount: { amount: flat.amount.toString(), currency: flat.currency },
        }
      : {
          type: "percentage",
          basisPoints: percentToBasisPoints(values.percent) ?? 0,
        };
  const duration: Schemas["CommissionRule"]["duration"] =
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

/** The API's request body for validated form values. */
export function programRequest(values: ProgramFormValues) {
  return {
    name: values.name.trim(),
    slug: values.slug,
    websiteUrl: values.websiteUrl,
    approval: values.approval,
    attribution: values.attribution,
    cookieDays: Number(values.cookieDays),
    holdDays: Number(values.holdDays),
    customerCouponId: values.customerCouponId.trim() || null,
    commission: commissionOf(values),
    commissionEmails: values.commissionEmails === "on",
  };
}

/** An existing program as form values, for editing it. */
export function programFormValues(
  program: Schemas["Program"],
): ProgramFormValues {
  const { reward, duration } = program.commission;
  return {
    ...emptyProgram,
    name: program.name,
    slug: program.slug,
    websiteUrl: program.websiteUrl,
    approval: program.approval,
    attribution: program.attribution,
    rewardType: reward.type,
    percent:
      reward.type === "percentage"
        ? basisPointsToPercent(reward.basisPoints)
        : emptyProgram.percent,
    ...(reward.type === "flat"
      ? {
          flatAmount: toMajorUnits(reward.amount),
          currency: reward.amount.currency,
        }
      : {}),
    duration: duration.type,
    months: duration.type === "months" ? String(duration.months) : "12",
    cookieDays: String(program.cookieDays),
    holdDays: String(program.holdDays),
    customerCouponId: program.customerCouponId ?? "",
    commissionEmails: program.commissionEmails ? "on" : "off",
    initialRate: program.commission.initialReward ? "payments" : "none",
    initialPercent: program.commission.initialReward
      ? basisPointsToPercent(program.commission.initialReward.basisPoints)
      : emptyProgram.initialPercent,
    initialPayments: program.commission.initialReward
      ? String(program.commission.initialReward.payments)
      : emptyProgram.initialPayments,
  };
}

function toMajorUnits({ amount, currency }: Schemas["Money"]): string {
  return toDecimalString(money(BigInt(amount), currency));
}
