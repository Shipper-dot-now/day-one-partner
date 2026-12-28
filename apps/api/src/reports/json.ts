import { isTimeZone, MAX_REPORT_DAYS, REPORT_DIMENSIONS } from "@dop/core";
import { z } from "@hono/zod-openapi";
import { MoneyJson } from "../lib/money-json.ts";

/** What a report covers; the CSV takes the same minus `limit`. */
export const ReportParamsJson = z.object({
  from: z.iso
    .date()
    .optional()
    .openapi({
      description: `First day (YYYY-MM-DD, in tz). Default 29 days before to. At most ${MAX_REPORT_DAYS} days in all.`,
      example: "2026-12-01",
    }),
  to: z.iso.date().optional().openapi({
    description: "Last day, included (YYYY-MM-DD, in tz). Default today.",
    example: "2026-12-31",
  }),
  tz: z
    .string()
    .max(64)
    .refine(isTimeZone, "Unknown time zone")
    .default("UTC")
    .openapi({
      description:
        'IANA time zone the days are counted in, e.g. "Europe/Berlin"',
    }),
  programId: z
    .uuid()
    .optional()
    .openapi({ description: "Only this program; default every program" }),
  by: z.enum(REPORT_DIMENSIONS).default("affiliate").openapi({
    description:
      "What each row is: affiliate, program, link (referral link or code), source (how the customer was credited), referrer (the host the click came from) or landing_page (host and path the click landed on)",
  }),
});

export const ReportQueryJson = ReportParamsJson.extend({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(500)
    .default(50)
    .openapi({ description: "At most this many rows, best first" }),
});

const ReportMetricsJson = z
  .object({
    clicks: z
      .number()
      .int()
      .nullable()
      .describe("Visits through a referral link; null when grouped by source"),
    referredCustomers: z
      .number()
      .int()
      .describe("Customers credited to affiliates in the range"),
    payingCustomers: z
      .number()
      .int()
      .describe(
        "Referred customers who made a commissioned payment in the range",
      ),
    conversionRate: z
      .number()
      .min(0)
      .nullable()
      .describe("Referred customers per click; null without clicks"),
    sales: z
      .array(MoneyJson)
      .describe("What those customers paid, excluding tax, before refunds"),
    commissions: z
      .array(MoneyJson)
      .describe("What affiliates earned on those payments, refunds taken off"),
  })
  .openapi("ReportMetrics");

const ReportRowJson = ReportMetricsJson.extend({
  key: z
    .string()
    .nullable()
    .describe(
      "The affiliate, program or referral code id, the source, host or page; null when missing (e.g. direct visits)",
    ),
  label: z.string().describe("What to call the row"),
}).openapi("ReportRow");

const RangeJson = z.object({ from: z.string(), to: z.string() });

export const ReportJson = z
  .object({
    range: RangeJson.extend({ tz: z.string(), days: z.number().int() }),
    previousRange: RangeJson.describe("The same number of days just before"),
    by: z.enum(REPORT_DIMENSIONS),
    totals: ReportMetricsJson,
    previousTotals: ReportMetricsJson,
    rows: z.array(ReportRowJson),
    rowCount: z.number().int().describe("Rows in all, before the limit"),
  })
  .openapi("Report");
