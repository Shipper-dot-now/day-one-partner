import { dailySeries, statsWindow, totals } from "@dop/core";
import type { Database } from "@dop/db";
import { dailyCounts, type StatsQuery, type StatsScope } from "./queries.ts";

export type PreparedStats = ReturnType<typeof prepareStats>;

/** What to count for one scope over the requested days. */
export function prepareStats(input: {
  scope: StatsScope;
  params: { days: string; tz: string };
  livemode: boolean;
}) {
  const { scope, params, livemode } = input;
  const window = statsWindow({
    now: new Date(),
    days: Number(params.days),
    timeZone: params.tz,
  });
  const query: StatsQuery = {
    scope,
    livemode,
    timeZone: params.tz,
    from: window.from,
    since: window.since,
  };
  return { window: { ...window, tz: params.tz }, query };
}

/** The range, totals and per-day series. */
export async function statsSummary(
  db: Database,
  { window, query }: PreparedStats,
) {
  const counts = await dailyCounts(db, query);
  const daily = dailySeries({ from: window.from, to: window.to, ...counts });
  return {
    range: { from: window.from, to: window.to, tz: window.tz },
    totals: totals(daily),
    daily,
  };
}
