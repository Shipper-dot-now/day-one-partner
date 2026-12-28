import {
  csvPlain,
  csvRows,
  csvText,
  type ReportDimension,
  toDecimalString,
} from "@dop/core";
import type { CurrencyTotal, ReportRow } from "./report.ts";

/** The most rows one CSV holds; a report is a summary, not a dump. */
export const REPORT_CSV_ROWS = 10_000;

/** Every currency any row has money in, in order. */
function currenciesOf(rows: ReportRow[]): string[] {
  const all = new Set<string>();
  for (const row of rows) {
    for (const m of [...row.sales, ...row.commissions]) all.add(m.currency);
  }
  return [...all].sort();
}

/** Decimal major units, then the exact minor-unit integer; empty for none. */
function amounts(list: CurrencyTotal[], currency: string): string[] {
  const found = list.find((m) => m.currency === currency);
  if (!found) return ["0", "0"];
  const money = { amount: BigInt(found.amount), currency };
  return [csvPlain(toDecimalString(money)), csvPlain(found.amount)];
}

/**
 * The report as CSV: one line per row, with a pair of money columns
 * (decimal, then minor units) per currency for sales and for commissions.
 */
export function reportCsv(input: {
  by: ReportDimension;
  rows: ReportRow[];
}): string {
  const currencies = currenciesOf(input.rows);
  const header = [
    input.by,
    "key",
    "clicks",
    "referred_customers",
    "paying_customers",
    "conversion_rate",
    ...currencies.flatMap((c) => [
      `sales_${c}`,
      `sales_${c}_minor`,
      `commissions_${c}`,
      `commissions_${c}_minor`,
    ]),
  ];
  const lines = input.rows.map((row) => [
    csvText(row.label),
    csvText(row.key ?? ""),
    csvPlain(row.clicks === null ? "" : String(row.clicks)),
    csvPlain(String(row.referredCustomers)),
    csvPlain(String(row.payingCustomers)),
    csvPlain(row.conversionRate === null ? "" : row.conversionRate.toFixed(4)),
    ...currencies.flatMap((c) => [
      ...amounts(row.sales, c),
      ...amounts(row.commissions, c),
    ]),
  ]);
  return csvRows([header.map(csvPlain), ...lines]);
}
