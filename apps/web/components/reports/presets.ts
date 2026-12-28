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

/** A new first day; the last day moves up with it if it would be earlier. */
export function withFrom(filters: ReportFilters, from: string): ReportFilters {
  return { ...filters, from, to: filters.to < from ? from : filters.to };
}

/** A new last day; the first day moves back with it if it would be later. */
export function withTo(filters: ReportFilters, to: string): ReportFilters {
  return { ...filters, to, from: filters.from > to ? to : filters.from };
}
