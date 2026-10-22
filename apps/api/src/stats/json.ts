import { isTimeZone } from "@dop/core";
import { z } from "@hono/zod-openapi";
import { MoneyJson } from "../lib/money-json.ts";

export const StatsQueryJson = z.object({
  days: z.enum(["7", "30", "90"]).default("30"),
  /** IANA time zone the days are counted in, e.g. "Europe/Berlin". */
  tz: z.string().max(64).refine(isTimeZone, "Unknown time zone").default("UTC"),
});

const Rate = z
  .number()
  .min(0)
  .nullable()
  .describe(
    "Referred customers per click; null before the first click. Can exceed 1 when sales come through a bare code, which records no click.",
  );

export const StatsTotalsJson = z
  .object({
    clicks: z.number().int(),
    referredCustomers: z.number().int(),
    conversionRate: Rate,
  })
  .openapi("StatsTotals");

export const StatsDayJson = z
  .object({
    day: z.string().describe("YYYY-MM-DD in the requested time zone"),
    clicks: z.number().int(),
    referredCustomers: z.number().int(),
  })
  .openapi("StatsDay");

const StatsRangeJson = z
  .object({
    from: z.string(),
    to: z.string(),
    tz: z.string(),
  })
  .openapi("StatsRange");

export const AffiliateStatsJson = z
  .object({
    affiliateId: z.uuid(),
    name: z.string(),
    clicks: z.number().int(),
    referredCustomers: z.number().int(),
    conversionRate: Rate,
  })
  .openapi("AffiliateStats");

export const StatsMoneyJson = z
  .object({
    /**
     * What referred customers paid in the range, excluding tax and before
     * refunds: payments that earned a commission the company didn't reject.
     */
    sales: z.array(MoneyJson),
    /** What promoters earned on those payments, refunds and disputes off. */
    commissions: z.array(MoneyJson),
  })
  .openapi("StatsMoney");

export const ProgramStatsJson = z
  .object({
    range: StatsRangeJson,
    totals: StatsTotalsJson,
    money: StatsMoneyJson,
    daily: z.array(StatsDayJson),
    topAffiliates: z.array(AffiliateStatsJson),
  })
  .openapi("ProgramStats");

export const AffiliateOwnStatsJson = z
  .object({
    range: StatsRangeJson,
    totals: StatsTotalsJson,
    daily: z.array(StatsDayJson),
  })
  .openapi("MembershipStats");
