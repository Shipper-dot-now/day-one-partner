import { z } from "@hono/zod-openapi";
import { MoneyJson } from "../lib/money-json.ts";

/** How a workspace is billed by us, and where it stands this month. */
export const BillingJson = z
  .object({
    /** False on installs without billing: everything is free. */
    enabled: z.boolean(),
    plan: z.union([
      z.object({
        model: z.enum(["flat", "percentage"]),
        /** Monthly usage that stays free. */
        freeUpTo: MoneyJson,
        /** Percentage plans: the fee on usage above the free limit. */
        ratePercent: z.string().nullable(),
        basis: z.enum(["affiliate_revenue", "total_revenue"]),
      }),
      z.null(),
    ]),
    usage: z.union([
      z.object({
        month: z.string(),
        /** Counted towards the limit (US dollars). */
        amount: MoneyJson,
        /** Other currencies, shown but not counted. */
        otherCurrencies: z.array(MoneyJson),
        computedAt: z.iso.datetime(),
      }),
      z.null(),
    ]),
    overLimit: z.boolean(),
    /** Percentage plans: this month's fee so far. */
    estimatedFee: z.union([MoneyJson, z.null()]),
    subscription: z.union([
      z.object({
        status: z.string(),
        currentPeriodEnd: z.iso.datetime().nullable(),
      }),
      z.null(),
    ]),
  })
  .openapi("Billing");
