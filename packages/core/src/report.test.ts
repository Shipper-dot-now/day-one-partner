import { describe, expect, it } from "vitest";
import {
  dimensionHasClicks,
  periodChange,
  rangeBounds,
  rangeDays,
  rankReportRows,
  reportLabel,
  reportRanges,
} from "./report.ts";

describe("report ranges", () => {
  it("counts both ends", () => {
    expect(rangeDays({ from: "2026-12-01", to: "2026-12-01" })).toBe(1);
    expect(rangeDays({ from: "2026-12-01", to: "2026-12-31" })).toBe(31);
    expect(rangeDays({ from: "2028-01-01", to: "2028-12-31" })).toBe(366);
  });

  it("puts the previous period just before, the same length", () => {
    expect(reportRanges({ from: "2026-12-01", to: "2026-12-31" })).toEqual({
      ok: true,
      current: { from: "2026-12-01", to: "2026-12-31" },
      previous: { from: "2026-10-31", to: "2026-11-30" },
      days: 31,
    });
    expect(
      reportRanges({ from: "2026-03-01", to: "2026-03-01" }),
    ).toMatchObject({ previous: { from: "2026-02-28", to: "2026-02-28" } });
  });

  it("refuses reversed and over-long ranges", () => {
    expect(reportRanges({ from: "2026-12-02", to: "2026-12-01" })).toEqual({
      ok: false,
      error: "range_reversed",
    });
    expect(reportRanges({ from: "2028-01-01", to: "2028-12-31" }).ok).toBe(
      true,
    );
    expect(reportRanges({ from: "2026-01-01", to: "2027-01-02" })).toEqual({
      ok: false,
      error: "range_too_long",
    });
  });

  it("bounds the range with a day's margin for any time zone", () => {
    expect(rangeBounds({ from: "2026-12-01", to: "2026-12-31" })).toEqual({
      since: new Date("2026-11-30T00:00:00Z"),
      until: new Date("2027-01-02T00:00:00Z"),
    });
  });
});

describe("report rows", () => {
  it("gives the change against the previous period", () => {
    expect(periodChange(15, 10)).toBe(0.5);
    expect(periodChange(5, 10)).toBe(-0.5);
    expect(periodChange(3, 0)).toBeNull();
  });

  it("names rows", () => {
    const names = new Map([["a1", "Ada"]]);
    expect(reportLabel({ by: "affiliate", key: "a1", names })).toBe("Ada");
    expect(reportLabel({ by: "affiliate", key: "gone", names })).toBe(
      "Deleted affiliate",
    );
    expect(reportLabel({ by: "source", key: "checkout", names })).toBe(
      "Tracked link",
    );
    expect(reportLabel({ by: "source", key: "new_kind", names })).toBe(
      "new_kind",
    );
    expect(reportLabel({ by: "referrer", key: "google.com", names })).toBe(
      "google.com",
    );
    expect(reportLabel({ by: "referrer", key: null, names })).toBe(
      "Direct or not recorded",
    );
  });

  it("splits clicks by everything but source", () => {
    expect(dimensionHasClicks("source")).toBe(false);
    expect(dimensionHasClicks("referrer")).toBe(true);
  });

  it("ranks by paying customers, then referred, clicks and name", () => {
    const row = (
      label: string,
      paying: number,
      referred: number,
      clicks: number | null,
    ) => ({
      label,
      payingCustomers: paying,
      referredCustomers: referred,
      clicks,
    });
    const ranked = rankReportRows([
      row("b", 1, 5, 10),
      row("a", 1, 5, 10),
      row("c", 2, 1, 0),
      row("d", 1, 5, 20),
      row("e", 0, 9, null),
    ]);
    expect(ranked.map((r) => r.label)).toEqual(["c", "d", "a", "b", "e"]);
  });
});
