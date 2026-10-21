import { describe, expect, it } from "vitest";
import {
  addDays,
  conversionRate,
  dailySeries,
  isTimeZone,
  localDay,
  statsWindow,
  totals,
} from "./stats.ts";

describe("days", () => {
  it("finds the calendar day in the viewer's time zone", () => {
    const at = new Date("2026-10-19T23:30:00Z");
    expect(localDay(at, "UTC")).toBe("2026-10-19");
    expect(localDay(at, "Africa/Addis_Ababa")).toBe("2026-10-20");
    expect(localDay(at, "America/Los_Angeles")).toBe("2026-10-19");
  });

  it("adds days across month ends", () => {
    expect(addDays("2026-10-31", 1)).toBe("2026-11-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("rejects unknown time zones", () => {
    expect(isTimeZone("Europe/Berlin")).toBe(true);
    expect(isTimeZone("UTC")).toBe(true);
    expect(isTimeZone("Mars/Olympus")).toBe(false);
    expect(isTimeZone("+05:30")).toBe(false);
  });

  it("covers the last N days up to today", () => {
    const window = statsWindow({
      now: new Date("2026-10-19T12:00:00Z"),
      days: 7,
      timeZone: "UTC",
    });
    expect(window).toMatchObject({ from: "2026-10-13", to: "2026-10-19" });
    expect(window.since.getTime()).toBeLessThan(
      Date.parse("2026-10-13T00:00:00Z") - 14 * 3600_000,
    );
  });
});

describe("dailySeries", () => {
  it("fills every day, with zeros where nothing happened", () => {
    expect(
      dailySeries({
        from: "2026-10-17",
        to: "2026-10-19",
        clicks: [
          { day: "2026-10-17", count: 4 },
          { day: "2026-10-19", count: 2 },
        ],
        referredCustomers: [{ day: "2026-10-19", count: 1 }],
      }),
    ).toEqual([
      { day: "2026-10-17", clicks: 4, referredCustomers: 0 },
      { day: "2026-10-18", clicks: 0, referredCustomers: 0 },
      { day: "2026-10-19", clicks: 2, referredCustomers: 1 },
    ]);
  });
});

describe("totals", () => {
  it("adds up the days and computes the conversion rate", () => {
    expect(
      totals([
        { day: "2026-10-18", clicks: 6, referredCustomers: 1 },
        { day: "2026-10-19", clicks: 2, referredCustomers: 1 },
      ]),
    ).toEqual({ clicks: 8, referredCustomers: 2, conversionRate: 0.25 });
  });

  it("has no conversion rate before the first click", () => {
    expect(conversionRate(0, 0)).toBeNull();
  });
});
