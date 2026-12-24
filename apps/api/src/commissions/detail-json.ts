import type { Commission } from "@dop/db";
import { z } from "@hono/zod-openapi";
import { MoneyJson } from "../lib/money-json.ts";
import { CommissionRuleJson } from "../programs/json.ts";
import { CommissionJson } from "./json.ts";

export const CommissionEntryJson = z
  .object({
    id: z.uuid(),
    kind: z.enum([
      "earned",
      "refund",
      "refund_reversed",
      "dispute",
      "dispute_reinstated",
      "rejected",
      "superseded",
      "opening_balance",
      "payout",
      "payout_returned",
      "adjustment",
    ]),
    amount: MoneyJson,
    stripeAmount: z.union([MoneyJson, z.null()]),
    stripeObjectId: z.string().nullable(),
    stripeEventId: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi("CommissionEntry");

/** A company's hand change to a commission, with who made it and why. */
export const CommissionAdjustmentJson = z
  .object({
    id: z.uuid(),
    /** The ledger entry that holds the money. */
    entryId: z.uuid(),
    amount: MoneyJson,
    reason: z.string(),
    by: z.object({ id: z.string(), name: z.string() }).nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi("CommissionAdjustment");

export const CommissionDetailJson = z
  .object({
    commission: CommissionJson,
    base: MoneyJson,
    rule: z.union([CommissionRuleJson, z.null()]),
    review: z
      .object({
        decision: z.enum(["approved", "rejected"]),
        at: z.iso.datetime(),
        by: z.object({ id: z.string(), name: z.string() }).nullable(),
      })
      .nullable(),
    entries: z.array(CommissionEntryJson),
    adjustments: z.array(CommissionAdjustmentJson),
  })
  .openapi("CommissionDetail");

/** Older/imported records may have no usable snapshot. Never use today's rule. */
const RuleSnapshot = z.object({
  reward: z.discriminatedUnion("type", [
    z.object({
      type: z.literal("percentage"),
      basisPoints: z.int().min(1).max(10000),
    }),
    z.object({
      type: z.literal("flat"),
      amount: z.string().regex(/^[1-9]\d*$/),
      currency: MoneyJson.shape.currency,
    }),
  ]),
  duration: CommissionRuleJson.shape.duration,
  initialReward: CommissionRuleJson.shape.initialReward,
});

export function storedRule(value: Commission["rule"]) {
  const result = RuleSnapshot.safeParse(value);
  if (!result.success) return null;
  const { reward, duration, initialReward } = result.data;
  if (
    initialReward &&
    (reward.type !== "percentage" || duration.type === "once")
  )
    return null;
  return {
    reward:
      reward.type === "flat"
        ? {
            type: reward.type,
            amount: { amount: reward.amount, currency: reward.currency },
          }
        : reward,
    duration,
    ...(initialReward && { initialReward }),
  };
}
