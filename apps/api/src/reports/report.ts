import {
  conversionRate,
  dimensionHasClicks,
  type ReportDimension,
  rankReportRows,
  reportLabel,
} from "@dop/core";
import type { Database } from "@dop/db";
import {
  type CurrencyAmounts,
  clickCounts,
  earnedAmounts,
  payingCounts,
  referralCounts,
  salesAmounts,
} from "./counts.ts";
import type { Grouping, ReportQuery } from "./dimensions.ts";
import { rowNames } from "./names.ts";

type Key = string | null;

export type CurrencyTotal = { currency: string; amount: string };

export type ReportMetrics = {
  /** Null when the breakdown can't split clicks (by source). */
  clicks: number | null;
  referredCustomers: number;
  payingCustomers: number;
  conversionRate: number | null;
  sales: CurrencyTotal[];
  commissions: CurrencyTotal[];
};

export type ReportRow = ReportMetrics & { key: string | null; label: string };

const listed = (amounts: CurrencyAmounts | undefined): CurrencyTotal[] =>
  [...(amounts ?? new Map<string, string>())]
    .map(([currency, amount]) => ({ currency, amount }))
    .sort((a, b) => a.currency.localeCompare(b.currency));

/** Every metric, per key, for one grouping over one range. */
async function grouped(
  db: Database,
  input: { query: ReportQuery; by: Grouping },
): Promise<Map<Key, ReportMetrics>> {
  const [clicks, referred, paying, sales, earned] = await Promise.all([
    clickCounts(db, input),
    referralCounts(db, input),
    payingCounts(db, input),
    salesAmounts(db, input),
    earnedAmounts(db, input),
  ]);
  const keys = new Set<Key>([
    ...(clicks?.keys() ?? []),
    ...referred.keys(),
    ...paying.keys(),
    ...sales.keys(),
    ...earned.keys(),
  ]);
  const out = new Map<Key, ReportMetrics>();
  for (const key of keys) {
    const clickCount = clicks ? (clicks.get(key) ?? 0) : null;
    const referredCustomers = referred.get(key) ?? 0;
    out.set(key, {
      clicks: clickCount,
      referredCustomers,
      payingCustomers: paying.get(key) ?? 0,
      conversionRate:
        clickCount === null
          ? null
          : conversionRate(clickCount, referredCustomers),
      sales: listed(sales.get(key)),
      commissions: listed(earned.get(key)),
    });
  }
  return out;
}

const NOTHING: ReportMetrics = {
  clicks: 0,
  referredCustomers: 0,
  payingCustomers: 0,
  conversionRate: null,
  sales: [],
  commissions: [],
};

/** The whole range's numbers, for the totals and the previous period. */
export async function reportTotals(
  db: Database,
  query: ReportQuery,
): Promise<ReportMetrics> {
  return (await grouped(db, { query, by: "total" })).get("total") ?? NOTHING;
}

/** One row per affiliate, program, link, source, host or page, ranked. */
export async function reportRows(
  db: Database,
  input: { query: ReportQuery; by: ReportDimension },
): Promise<ReportRow[]> {
  const metrics = await grouped(db, input);
  const names = await rowNames(db, {
    by: input.by,
    workspaceId: input.query.workspaceId,
    keys: [...metrics.keys()],
  });
  const rows = [...metrics].map(([key, row]) => ({
    key,
    label: reportLabel({ by: input.by, key, names }),
    ...row,
    clicks: dimensionHasClicks(input.by) ? row.clicks : null,
  }));
  return rankReportRows(rows);
}
