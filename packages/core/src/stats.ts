/**
 * Program stats: clicks, referred customers and conversion rate, by day in
 * the viewer's time zone. Pure; the API counts rows and passes them in.
 */

/** A calendar day, "YYYY-MM-DD". */
export type Day = string;

export type DayCount = { day: Day; count: number };

export type StatsDay = { day: Day; clicks: number; referredCustomers: number };

export type StatsTotals = {
  clicks: number;
  referredCustomers: number;
  /**
   * Referred customers per click; null before the first click. Can pass 1
   * when sales come through a bare code, which records no click.
   */
  conversionRate: number | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;

const ZONE_NAMES = new Set(["UTC", ...Intl.supportedValuesOf("timeZone")]);

/**
 * A canonical IANA zone name like "Europe/Berlin". Offsets like "+05:30"
 * are refused: Intl takes them, but Postgres reads their sign backwards.
 */
export function isTimeZone(timeZone: string): boolean {
  return ZONE_NAMES.has(timeZone);
}

/** The calendar day `at` falls on in `timeZone`. */
export function localDay(at: Date, timeZone: string): Day {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

export function addDays(day: Day, days: number): Day {
  const date = new Date(`${day}T00:00:00Z`);
  return new Date(date.getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * The last `days` calendar days up to today in `timeZone`, plus an instant
 * safely before the first of them, for narrowing the query by timestamp.
 */
export function statsWindow(input: {
  now: Date;
  days: number;
  timeZone: string;
}): { from: Day; to: Day; since: Date } {
  const to = localDay(input.now, input.timeZone);
  return {
    from: addDays(to, -(input.days - 1)),
    to,
    // Time zones are at most 14 hours from UTC, so a day's margin covers it.
    since: new Date(input.now.getTime() - (input.days + 1) * DAY_MS),
  };
}

export function conversionRate(
  clicks: number,
  referredCustomers: number,
): number | null {
  return clicks > 0 ? referredCustomers / clicks : null;
}

/** One row per day from `from` to `to`, zero where nothing happened. */
export function dailySeries(input: {
  from: Day;
  to: Day;
  clicks: DayCount[];
  referredCustomers: DayCount[];
}): StatsDay[] {
  const byDay = (rows: DayCount[]) =>
    new Map(rows.map((row) => [row.day, row.count]));
  const clicks = byDay(input.clicks);
  const referred = byDay(input.referredCustomers);
  const series: StatsDay[] = [];
  for (let day = input.from; day <= input.to; day = addDays(day, 1)) {
    series.push({
      day,
      clicks: clicks.get(day) ?? 0,
      referredCustomers: referred.get(day) ?? 0,
    });
  }
  return series;
}

export function totals(series: StatsDay[]): StatsTotals {
  const clicks = series.reduce((sum, d) => sum + d.clicks, 0);
  const referredCustomers = series.reduce(
    (sum, d) => sum + d.referredCustomers,
    0,
  );
  return {
    clicks,
    referredCustomers,
    conversionRate: conversionRate(clicks, referredCustomers),
  };
}
