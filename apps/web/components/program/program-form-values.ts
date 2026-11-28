import type { Schemas } from "@dop/api-client";
import { money, parseMoney, toDecimalString } from "@dop/core";
import { z } from "zod";
import {
  type CommissionFormValues,
  commissionFormValues,
  commissionOf,
  commissionShape,
  emptyCommission,
  validateCommission,
} from "./commission-values";
import {
  type TierFormValues,
  tierFormValues,
  tierShape,
  tiersOf,
  validateTiers,
} from "./tier-values";

/** The program form's fields, as the strings people type. */
export type ProgramFormValues = CommissionFormValues & {
  name: string;
  slug: string;
  websiteUrl: string;
  approval: "auto" | "manual";
  attribution: "last_click" | "first_click";
  cookieDays: string;
  holdDays: string;
  /** A Stripe coupon ID referred customers get; empty for none. */
  customerCouponId: string;
  /** Whether affiliates are emailed when they earn. */
  commissionEmails: "on" | "off";
  /** Sales through an affiliate's paid ad: held for review, or paid. */
  paidAdReferrals: "review" | "allow";
  /** The least an affiliate is paid at once; empty for no minimum. */
  minimumPayout: string;
  minimumPayoutCurrency: string;
  /** Commissions above this are held for review; empty for no limit. */
  reviewAbove: string;
  reviewAboveCurrency: string;
  /** Performance tiers, fewest customers first; empty for none. */
  tiers: TierFormValues[];
};

export const emptyProgram: ProgramFormValues = {
  ...emptyCommission,
  name: "",
  slug: "",
  websiteUrl: "https://",
  approval: "manual",
  attribution: "last_click",
  cookieDays: "60",
  holdDays: "30",
  customerCouponId: "",
  commissionEmails: "on",
  paidAdReferrals: "review",
  minimumPayout: "",
  minimumPayoutCurrency: "USD",
  reviewAbove: "",
  reviewAboveCurrency: "USD",
  tiers: [],
};

const wholeDays = (min: number) =>
  z
    .string()
    .regex(/^\d{1,3}$/, "Enter a whole number of days.")
    .refine((v) => Number(v) >= min && Number(v) <= 365, {
      message: `Between ${min} and 365 days.`,
    });

const currencyCode = z
  .string()
  .regex(/^[A-Z]{3}$/, "A 3-letter code, like USD.");

/** Checks what the API checks, so mistakes show beside the field. */
export const programFormSchema = z
  .object({
    ...commissionShape,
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
    cookieDays: wholeDays(1),
    holdDays: wholeDays(0),
    customerCouponId: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]{0,255}$/, "A Stripe coupon ID, like SUMMER20."),
    commissionEmails: z.enum(["on", "off"]),
    paidAdReferrals: z.enum(["review", "allow"]),
    minimumPayout: z.string().trim(),
    minimumPayoutCurrency: currencyCode,
    reviewAbove: z.string().trim(),
    reviewAboveCurrency: currencyCode,
    ...tierShape,
  })
  .superRefine((values, ctx) => {
    validateCommission(values, ctx);
    validateTiers(values, ctx);
    validateLimits(values, ctx);
  });

/** A money limit as typed: null for none, undefined if it doesn't parse. */
function limitOf(typed: string, currency: string) {
  if (!typed.trim()) return null;
  try {
    const limit = parseMoney(typed, currency);
    return limit.amount > 0n ? limit : undefined;
  } catch {
    return undefined;
  }
}

function validateLimits(values: ProgramFormValues, ctx: z.RefinementCtx) {
  const message = "Enter an amount, like 50, or leave it empty.";
  if (limitOf(values.minimumPayout, values.minimumPayoutCurrency) === undefined)
    ctx.addIssue({ code: "custom", path: ["minimumPayout"], message });
  if (limitOf(values.reviewAbove, values.reviewAboveCurrency) === undefined)
    ctx.addIssue({ code: "custom", path: ["reviewAbove"], message });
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
    commissionTiers: tiersOf(values),
    commissionEmails: values.commissionEmails === "on",
    paidAdReferrals: values.paidAdReferrals,
    minimumPayout: limitRequest(
      values.minimumPayout,
      values.minimumPayoutCurrency,
    ),
    reviewAbove: limitRequest(values.reviewAbove, values.reviewAboveCurrency),
  };
}

/** A money limit for the API; null for none. */
function limitRequest(typed: string, currency: string) {
  const limit = limitOf(typed, currency);
  return limit
    ? { amount: limit.amount.toString(), currency: limit.currency }
    : null;
}

/** An existing program as form values, for editing it. */
export function programFormValues(
  program: Schemas["Program"],
): ProgramFormValues {
  return {
    ...emptyProgram,
    ...commissionFormValues(program.commission),
    name: program.name,
    slug: program.slug,
    websiteUrl: program.websiteUrl,
    approval: program.approval,
    attribution: program.attribution,
    cookieDays: String(program.cookieDays),
    holdDays: String(program.holdDays),
    customerCouponId: program.customerCouponId ?? "",
    commissionEmails: program.commissionEmails ? "on" : "off",
    paidAdReferrals: program.paidAdReferrals,
    minimumPayout: limitText(program.minimumPayout),
    minimumPayoutCurrency: program.minimumPayout?.currency ?? "USD",
    reviewAbove: limitText(program.reviewAbove),
    reviewAboveCurrency: program.reviewAbove?.currency ?? "USD",
    tiers: tierFormValues(program.commissionTiers),
  };
}

/** A money limit as the form shows it; empty for none. */
function limitText(limit: Schemas["Money"] | null): string {
  return limit
    ? toDecimalString(money(BigInt(limit.amount), limit.currency))
    : "";
}
