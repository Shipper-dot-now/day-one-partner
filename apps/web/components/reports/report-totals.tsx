import type { Schemas } from "@dop/api-client";
import { periodChange } from "@dop/core";
import { formatCount, formatRate } from "@/components/stats/format";
import { Tile } from "@/components/stats/stat-tiles";
import { formatMoney } from "@/lib/money";

const signed = new Intl.NumberFormat(undefined, {
  style: "percent",
  maximumFractionDigits: 0,
  signDisplay: "exceptZero",
});

/** "the 30 days before", or "the day before" for a one-day range. */
function periodBefore(days: number): string {
  return days === 1 ? "the day before" : `the ${days} days before`;
}

/** "+12% vs the 30 days before", or what it was when it can't be compared. */
function versus(input: { current: number; previous: number; days: number }) {
  const change = periodChange(input.current, input.previous);
  const earlier = periodBefore(input.days);
  if (change === null) {
    return input.current > 0 ? `None in ${earlier}` : `Also none in ${earlier}`;
  }
  return `${signed.format(change)} vs ${earlier} (${formatCount(input.previous)})`;
}

export function amounts(list: Schemas["Money"][]): string {
  return list.length > 0 ? list.map(formatMoney).join(" · ") : "—";
}

/** What it was in the days before, in words when there was nothing. */
function before(value: string, days: number): string {
  return value === "—"
    ? `Nothing in ${periodBefore(days)}`
    : `${value} in ${periodBefore(days)}`;
}

/** The range's totals, each next to the same number of days before. */
export function ReportTotals({ report }: { report: Schemas["Report"] }) {
  const { totals, previousTotals: prior } = report;
  const days = report.range.days;
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <Tile
        label="Clicks"
        value={formatCount(totals.clicks ?? 0)}
        hint={versus({
          current: totals.clicks ?? 0,
          previous: prior.clicks ?? 0,
          days,
        })}
      />
      <Tile
        label="Referred customers"
        value={formatCount(totals.referredCustomers)}
        hint={versus({
          current: totals.referredCustomers,
          previous: prior.referredCustomers,
          days,
        })}
      />
      <Tile
        label="Paying customers"
        value={formatCount(totals.payingCustomers)}
        hint={versus({
          current: totals.payingCustomers,
          previous: prior.payingCustomers,
          days,
        })}
      />
      <Tile
        label="Conversion rate"
        value={formatRate(totals.conversionRate)}
        hint={before(formatRate(prior.conversionRate), days)}
      />
      <Tile
        label="Referred sales"
        value={amounts(totals.sales)}
        hint={before(amounts(prior.sales), days)}
      />
      <Tile
        label="Commissions"
        value={amounts(totals.commissions)}
        hint={before(amounts(prior.commissions), days)}
      />
    </div>
  );
}
