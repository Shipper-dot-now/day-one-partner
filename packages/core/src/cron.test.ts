import { describe, expect, it } from "vitest";
import { cronMatches, parseCron } from "./cron.ts";

const at = (iso: string) => new Date(iso);
const fires = (expression: string, iso: string) =>
  cronMatches(parseCron(expression), at(iso));

describe("cron schedules", () => {
  it("fires every minute", () => {
    expect(fires("* * * * *", "2026-10-25T13:37:00Z")).toBe(true);
  });

  it("fires at a fixed time each day, in UTC", () => {
    expect(fires("15 3 * * *", "2026-10-25T03:15:00Z")).toBe(true);
    expect(fires("15 3 * * *", "2026-10-25T03:16:00Z")).toBe(false);
    expect(fires("15 3 * * *", "2026-10-25T04:15:00Z")).toBe(false);
  });

  it("steps through the hour", () => {
    for (const minute of ["00", "15", "30", "45"]) {
      expect(fires("*/15 * * * *", `2026-10-25T10:${minute}:00Z`)).toBe(true);
    }
    expect(fires("*/15 * * * *", "2026-10-25T10:20:00Z")).toBe(false);
    expect(fires("20 * * * *", "2026-10-25T23:20:00Z")).toBe(true);
  });

  it("reads lists, ranges and stepped ranges", () => {
    expect(fires("0 9,17 * * *", "2026-10-25T17:00:00Z")).toBe(true);
    expect(fires("0 9-11 * * *", "2026-10-25T10:00:00Z")).toBe(true);
    expect(fires("0-30/10 * * * *", "2026-10-25T10:20:00Z")).toBe(true);
    expect(fires("0-30/10 * * * *", "2026-10-25T10:40:00Z")).toBe(false);
  });

  it("matches either restricted day field, like classic cron", () => {
    // 2026-10-25 is a Sunday (0); the 1st is not.
    expect(fires("0 0 1 * 0", "2026-10-25T00:00:00Z")).toBe(true);
    expect(fires("0 0 1 * 0", "2026-11-01T00:00:00Z")).toBe(true);
    expect(fires("0 0 1 * 0", "2026-10-26T00:00:00Z")).toBe(false);
    expect(fires("0 0 * * 1", "2026-10-26T00:00:00Z")).toBe(true);
  });

  it("refuses schedules that aren't five valid fields", () => {
    expect(() => parseCron("* * * *")).toThrow(RangeError);
    expect(() => parseCron("60 * * * *")).toThrow(RangeError);
    expect(() => parseCron("*/0 * * * *")).toThrow(RangeError);
    expect(() => parseCron("a * * * *")).toThrow(RangeError);
    expect(() => parseCron("5-1 * * * *")).toThrow(RangeError);
  });
});
