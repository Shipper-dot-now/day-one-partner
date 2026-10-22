import { z } from "zod";

export const customerReviewValues = z
  .object({
    affiliateId: z.uuid("Choose the original referrer."),
    stripeCustomerId: z
      .string()
      .regex(
        /^cus_[A-Za-z0-9]+$/,
        "Enter the Stripe customer ID from your billing crosswalk.",
      ),
    billingEvidence: z
      .string()
      .trim()
      .min(1, "Describe how you matched this source customer to Stripe.")
      .max(2000),
    knowledge: z.enum(["unknown", "known"]),
    commissionedPayments: z.string().regex(/^[0-9]*$/),
    firstPaidAt: z.string(),
    historyEvidence: z.string().max(2000),
    confirmed: z
      .boolean()
      .refine(Boolean, "Confirm the original campaign and reward terms."),
  })
  .superRefine((value, ctx) => {
    if (value.knowledge !== "known") return;
    if (
      !/^[0-9]+$/.test(value.commissionedPayments) ||
      Number(value.commissionedPayments) > 2147483647
    )
      ctx.addIssue({
        code: "custom",
        path: ["commissionedPayments"],
        message:
          "Enter the verified number of previously commissioned payments.",
      });
    if (!value.historyEvidence.trim())
      ctx.addIssue({
        code: "custom",
        path: ["historyEvidence"],
        message: "Describe the source evidence for this history.",
      });
    if (
      Number(value.commissionedPayments) > 0 &&
      !Number.isFinite(Date.parse(value.firstPaidAt))
    )
      ctx.addIssue({
        code: "custom",
        path: ["firstPaidAt"],
        message:
          "Choose the first payment that earned commission in the old platform.",
      });
    if (Number(value.commissionedPayments) === 0 && value.firstPaidAt)
      ctx.addIssue({
        code: "custom",
        path: ["firstPaidAt"],
        message:
          "Leave the first payment empty when no payment earned commission.",
      });
  });
export const customerReviewDefaults = {
  affiliateId: "",
  stripeCustomerId: "",
  billingEvidence: "",
  knowledge: "unknown" as "known" | "unknown",
  commissionedPayments: "",
  firstPaidAt: "",
  historyEvidence: "",
  confirmed: false,
};
