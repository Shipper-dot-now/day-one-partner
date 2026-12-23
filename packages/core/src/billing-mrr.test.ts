import { describe, expect, it } from "vitest";
import { chargeDateFor, freeStartEnds, freeStartOver } from "./billing-mrr.ts";
import { money } from "./money.ts";

const startedAt = new Date("2026-12-10T12:00:00Z");
const over = (at: string, revenue: bigint) =>
  freeStartOver({
    startedAt,
    affiliateRevenue: money(revenue, "USD"),
    freeUpTo: money(1_000_000n, "USD"),
    at: new Date(at),
  });

describe("the free start", () => {
  it("lasts 30 days", () => {
    expect(freeStartEnds(startedAt)).toEqual(new Date("2027-01-09T12:00:00Z"));
    expect(over("2027-01-01T00:00:00Z", 0n)).toBe(false);
    expect(over("2027-02-01T00:00:00Z", 0n)).toBe(true);
  });

  it("ends sooner once affiliates brought in more than the free amount", () => {
    expect(over("2027-01-01T00:00:00Z", 1_000_000n)).toBe(false);
    expect(over("2027-01-01T00:00:00Z", 1_000_001n)).toBe(true);
  });
});

describe("chargeDateFor", () => {
  it("leaves a week after the email", () => {
    expect(chargeDateFor(startedAt)).toEqual(new Date("2026-12-17T12:00:00Z"));
  });
});
