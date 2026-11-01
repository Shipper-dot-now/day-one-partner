import type { MigrationRawRow, SourceRule } from "@dop/db";
import { z } from "zod";

// Strict: a condition or option Tolt adds later could change what a flow
// pays, so anything unrecognised sends the flow to review.
const condition = z
  .object({
    kind: z.literal("condition"),
    type: z.literal("customer_transaction_count"),
    operator: z.literal("equals"),
    value: z.union([z.literal("1"), z.literal(1)]),
  })
  .strict();
const conditions = z.union([
  z.null(),
  condition,
  z.object({
    kind: z.literal("group"),
    operator: z.literal("AND"),
    children: z.array(condition).max(1),
  }),
]);
const flow = z.object({
  event: z.literal("transaction_created"),
  action_type: z.literal("generate_commission"),
  active: z.literal(true),
  campaign_id: z.null(),
  action: z.object({
    type: z.literal("percentage"),
    value: z.union([z.string(), z.number()]).transform(String),
  }),
  conditions,
  partner_overrides: z.array(z.json()).length(0),
  link_overrides: z.array(z.json()).length(0),
  options: z
    .object({
      auto_approval: z.object({
        type: z.enum(["immediate", "delay"]),
        delay_days: z.number().int().min(0).max(365),
      }),
      product_limits: z.object({ enabled: z.literal(false) }),
      prorate_yearly_subscription: z.object({ enabled: z.literal(false) }),
    })
    .strict(),
});
export function toltRule(
  program: MigrationRawRow,
  flows: MigrationRawRow[],
): SourceRule | null {
  if (flows.length !== 1) return null;
  const parsed = flow.safeParse(flows[0]);
  const cookieDays = z
    .number()
    .int()
    .min(1)
    .max(365)
    .safeParse(program.cookie_duration);
  if (!parsed.success || !cookieDays.success) return null;
  const rate = parsed.data.action.value;
  if (!/^\d+(\.\d{1,2})?$/.test(rate)) return null;
  const [whole = "0", fraction = ""] = rate.split(".");
  const points = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  if (points < 1n || points > 10000n) return null;
  const once =
    parsed.data.conditions !== null &&
    ("children" in parsed.data.conditions
      ? parsed.data.conditions.children.length > 0
      : true);
  return {
    commissionType: "percentage",
    basisPoints: Number(points),
    amount: null,
    currency: null,
    duration: once ? "once" : "lifetime",
    months: null,
    cookieDays: cookieDays.data,
    holdDays:
      parsed.data.options.auto_approval.type === "delay"
        ? parsed.data.options.auto_approval.delay_days
        : 0,
    attribution: "first_click",
  };
}
