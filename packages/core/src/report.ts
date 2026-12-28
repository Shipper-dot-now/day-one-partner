/**
 * Reports: the program's numbers over any range of days, broken down by
 * affiliate, program, link, how customers were credited, traffic source or
 * landing page, next to the period before. Pure; the API counts rows.
 */
import { addDays, type Day } from "./stats.ts";

export const REPORT_DIMENSIONS = [
  "affiliate",
  "program",
  "link",
  "source",
  "referrer",
  "landing_page",
] as const;

export type ReportDimension = (typeof REPORT_DIMENSIONS)[number];

/** The longest range one report covers: a leap year. */
export const MAX_REPORT_DAYS = 366;

export type ReportRange = { from: Day; to: Day };

const DAY_MS = 24 * 60 * 60 * 1000;

const dayStart = (day: Day) => new Date(`${day}T00:00:00Z`).getTime();

/** How many calendar days `from` to `to` covers, both included. */
export function rangeDays({ from, to }: ReportRange): number {
  return Math.round((dayStart(to) - dayStart(from)) / DAY_MS) + 1;
}

export type ReportRanges =
  | { ok: true; current: ReportRange; previous: ReportRange; days: number }
  | { ok: false; error: "range_reversed" | "range_too_long" };

/** The range asked for, and the same number of days just before it. */
export function reportRanges(range: ReportRange): ReportRanges {
  const days = rangeDays(range);
  if (days < 1) return { ok: false, error: "range_reversed" };
  if (days > MAX_REPORT_DAYS) return { ok: false, error: "range_too_long" };
  return {
    ok: true,
    current: range,
    previous: { from: addDays(range.from, -days), to: addDays(range.from, -1) },
    days,
  };
}

/**
 * Instants safely around a range of local days, for narrowing a query by
 * timestamp before the exact per-zone day check. Time zones are at most 14
 * hours from UTC, so a day's margin on each side covers every zone.
 */
export function rangeBounds({ from, to }: ReportRange): {
  since: Date;
  until: Date;
} {
  return {
    since: new Date(dayStart(from) - DAY_MS),
    until: new Date(dayStart(to) + 2 * DAY_MS),
  };
}

/** Change from the previous period as a fraction; null when it had none. */
export function periodChange(current: number, previous: number): number | null {
  return previous > 0 ? (current - previous) / previous : null;
}

const SOURCE_LABELS: Record<string, string> = {
  checkout: "Tracked link",
  customer_metadata: "Customer metadata",
  subscription_metadata: "Subscription metadata",
  import: "Import",
  promotion_code: "Promotion code",
  signup: "Sign-up",
  manual: "Credited by hand",
};

/** What a row is called when the thing it groups by is missing. */
const MISSING_LABELS: Record<ReportDimension, string> = {
  affiliate: "Deleted affiliate",
  program: "Deleted program",
  link: "No link (code, import or by hand)",
  source: "Unknown",
  referrer: "Direct or not recorded",
  landing_page: "Not recorded",
};

/**
 * The name shown for a row. Affiliates, programs and links are looked up by
 * id (`names`); sources get a readable name; hosts and pages show as is.
 */
export function reportLabel(input: {
  by: ReportDimension;
  key: string | null;
  names: ReadonlyMap<string, string>;
}): string {
  const { by, key, names } = input;
  if (key === null) return MISSING_LABELS[by];
  if (by === "source") return SOURCE_LABELS[key] ?? key;
  if (by === "referrer" || by === "landing_page") return key;
  return names.get(key) || MISSING_LABELS[by];
}

/** Whether clicks can be split by this dimension (sources start after one). */
export function dimensionHasClicks(by: ReportDimension): boolean {
  return by !== "source";
}

type Ranked = {
  payingCustomers: number;
  referredCustomers: number;
  clicks: number | null;
  label: string;
};

/** Most paying customers first, then referred customers, clicks and name. */
export function rankReportRows<T extends Ranked>(rows: T[]): T[] {
  return [...rows].sort(
    (a, b) =>
      b.payingCustomers - a.payingCustomers ||
      b.referredCustomers - a.referredCustomers ||
      (b.clicks ?? 0) - (a.clicks ?? 0) ||
      a.label.localeCompare(b.label),
  );
}
