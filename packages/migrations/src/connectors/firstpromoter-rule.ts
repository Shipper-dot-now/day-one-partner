import type { MigrationRawRow, SourceRule } from "@dop/db";
import { z } from "zod";
import { percentageBasisPoints } from "./provider-shared.ts";

/** FirstPromoter doesn't share its hold period; a longer hold only delays payout. */
export const FIRSTPROMOTER_DEFAULT_HOLD_DAYS = 30;

const step = z.object({
  unit: z.literal("cash"),
  flat_amount: z.literal(false),
  amount: z.union([z.number(), z.string()]),
  rules: z.array(z.record(z.string(), z.json())).optional(),
});
const reward = z.object({
  promoter_reward_type: z.literal("sale").nullable().optional(),
  new_customers_only: z.literal(false).nullable().optional(),
  duration: z.null().optional(),
  duration_in_months: z.number().int().min(1).max(120).nullable().optional(),
  schemas: z.array(step).min(1).max(2),
});
/** "While the customer has made at most N sales", FirstPromoter's first-sale step. */
const firstSales = z.object({
  type: z.literal("customer_sales_count"),
  condition: z.literal("less than or equal to"),
  value: z.number().int().min(1).max(10_000),
  filter_by: z.null().optional(),
});

/**
 * The destination rule for a FirstPromoter campaign's single sale reward: a
 * recurring percentage, optionally with a higher rate for each customer's
 * first N sales. Returns null for anything else, so it is never approximated.
 */
export function firstpromoterRule(
  campaign: MigrationRawRow,
  source: MigrationRawRow | undefined,
): SourceRule | null {
  const parsed = reward.safeParse(source);
  if (!parsed.success) return null;
  const rates = rewardRates(parsed.data.schemas);
  const cookieDays = z
    .number()
    .int()
    .min(1)
    .max(365)
    .safeParse(campaign.visitor_cookie_life);
  if (!rates || !cookieDays.success) return null;
  const months = parsed.data.duration_in_months ?? null;
  return {
    commissionType: "percentage",
    basisPoints: rates.recurring,
    amount: null,
    currency: null,
    duration: months ? "months" : "lifetime",
    months,
    cookieDays: cookieDays.data,
    holdDays: FIRSTPROMOTER_DEFAULT_HOLD_DAYS,
    attribution:
      campaign.first_click_model === true ? "first_click" : "last_click",
    initialReward: rates.initial,
  };
}

function rewardRates(steps: z.infer<typeof step>[]) {
  const [first, second] = steps;
  if (!first) return null;
  if (!second) {
    const recurring = percentageBasisPoints(first.amount);
    return first.rules?.length || recurring === null
      ? null
      : { recurring, initial: null };
  }
  const condition = firstSales.safeParse(first.rules?.[0]);
  const initial = percentageBasisPoints(first.amount);
  const recurring = percentageBasisPoints(second.amount);
  if (
    first.rules?.length !== 1 ||
    !condition.success ||
    second.rules?.length ||
    initial === null ||
    recurring === null
  )
    return null;
  return {
    recurring,
    initial: { basisPoints: initial, payments: condition.data.value },
  };
}
