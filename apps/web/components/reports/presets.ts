import { addDays, type Day, type ReportRange } from "@dop/core";
import type { ReportFilters } from "./queries";

export const PRESETS = [
  { id: "7", label: "Last 7 days" },
  { id: "30", label: "Last 30 days" },
  { id: "90", label: "Last 90 days" },
  { id: "this-month", label: "This month" },
  { id: "last-month", label: "Last month" },
  { id: "12-months", label: "Last 12 months" },
  { id: "custom", label: "Custom dates" },
] as const;

export type PresetId = (typeof PRESETS)[number]["id"];

const monthStart = (day: Day): Day => `${day.slice(0, 7)}-01`;

/** The days a preset covers, ending today (a custom range keeps its own). */
export function presetRange(
  id: Exclude<PresetId, "custom">,
  today: Day,
): ReportRange {
  switch (id) {
    case "7":
    case "30":
    case "90":
      return { from: addDays(today, -(Number(id) - 1)), to: today };
    case "this-month":
      return { from: monthStart(today), to: today };
    case "last-month": {
      const lastDay = addDays(monthStart(today), -1);
      return { from: monthStart(lastDay), to: lastDay };
    }
    case "12-months":
      return { from: addDays(today, -364), to: today };
  }
}

/** A plain day from 1900 to 9999; typing passes through 0002-11-30 and such. */
const settled = (day: string) => /^(19|[2-9]\d)\d\d-\d\d-\d\d$/.test(day);

/**
 * Why the picked days can't be reported on yet: a date still being typed,
 * or the days in the wrong order.
 */
export function dateProblem(
  filters: Pick<ReportFilters, "from" | "to">,
): "typing" | "reversed" | null {
  if (!settled(filters.from) || !settled(filters.to)) return "typing";
  return filters.from > filters.to ? "reversed" : null;
}
