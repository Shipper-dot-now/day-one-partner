import type { Schemas } from "@dop/api-client";
import { ADJUSTMENT_REASON_MAX, parseMoney } from "@dop/core";
import { z } from "zod";

/** An adjustment as people type it: a direction and an amount in major units. */
export type AdjustValues = {
  direction: "increase" | "decrease";
  amount: string;
  reason: string;
};

export const emptyAdjustment: AdjustValues = {
  direction: "increase",
  amount: "",
  reason: "",
};

function parsedAmount(amount: string, currency: string) {
  try {
    return parseMoney(amount, currency);
  } catch {
    return null;
  }
}

/**
 * The form's schema for a commission in `currency` with `net` (minor units)
 * left: checks what the API checks, so mistakes show beside the field.
 */
export function adjustSchema(currency: string, net: bigint) {
  return z
    .object({
      direction: z.enum(["increase", "decrease"]),
      amount: z.string(),
      reason: z
        .string()
        .trim()
        .min(1, "Say why, for your records.")
        .max(ADJUSTMENT_REASON_MAX, "Up to 500 characters."),
    })
    .superRefine((values, ctx) => {
      const parsed = parsedAmount(values.amount, currency);
      if (!parsed || parsed.amount <= 0n) {
        ctx.addIssue({
          code: "custom",
          path: ["amount"],
          message: "Enter an amount, like 25 or 9.99.",
        });
      } else if (values.direction === "decrease" && parsed.amount > net) {
        ctx.addIssue({
          code: "custom",
          path: ["amount"],
          message: "That's more than is left of this commission.",
        });
      }
    });
}

/** The API's request for validated values; `id` makes retries safe. */
export function adjustmentRequest(
  values: AdjustValues,
  input: { currency: string; id: string },
): Schemas["CommissionAdjustmentRequest"] {
  const parsed = parsedAmount(values.amount, input.currency);
  const amount = parsed?.amount ?? 0n;
  const signed = values.direction === "decrease" ? -amount : amount;
  return {
    id: input.id,
    amount: { amount: signed.toString(), currency: input.currency },
    reason: values.reason.trim(),
  };
}
