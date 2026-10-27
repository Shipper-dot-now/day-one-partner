import { describe, expect, it } from "vitest";
import {
  type BillingPlan,
  billingMonth,
  isOverLimit,
  monthBounds,
  monthlyFee,
  previousMonth,
} from "./billing.ts";
import { money } from "./money.ts";

const usd = (amount: bigint) => money(amount, "USD");
const flat: BillingPlan = { model: "flat", freeUpTo: usd(500_000n) };
const percentage: BillingPlan = {
  model: "percentage",
  freeUpTo: usd(500_000n),
  basisPoints: 150,
};
const monthlyFeePlan: BillingPlan = {
  model: "monthly_fee",
  freeUpTo: usd(1_000_000n),
  fee: usd(4_900n),
};

describe("billing months", () => {
  it("names the UTC month and its bounds", () => {
    expect(billingMonth(new Date("2026-10-31T23:59:59Z"))).toBe("2026-10");
    expect(billingMonth(new Date("2026-11-01T00:00:00Z"))).toBe("2026-11");
    expect(monthBounds("2026-12")).toEqual({
      start: new Date("2026-12-01T00:00:00Z"),
      end: new Date("2027-01-01T00:00:00Z"),
    });
  });

  it("steps back across a year", () => {
    expect(previousMonth("2026-01")).toBe("2025-12");
    expect(previousMonth("2026-10")).toBe("2026-09");
  });

  it("refuses something that isn't a month", () => {
    expect(() => monthBounds("2026-13" as never)).toThrow(RangeError);
  });
});

describe("the free limit", () => {
  it("is free up to and including the limit", () => {
    expect(isOverLimit(flat, usd(500_000n))).toBe(false);
    expect(isOverLimit(flat, usd(500_001n))).toBe(true);
  });
});

describe("monthlyFee", () => {
  it("charges the rate on usage above the limit only", () => {
    // 1.5% of $2,000.00 over the limit.
    expect(monthlyFee(percentage, usd(700_000n))).toEqual(usd(3_000n));
    expect(monthlyFee(percentage, usd(500_000n))).toEqual(usd(0n));
  });

  it("rounds half away from zero, to the cent", () => {
    // 1.5% of $0.33 is 0.495 cents.
    expect(monthlyFee(percentage, usd(500_033n))).toEqual(usd(0n));
    // 1.5% of $1.00 is 1.5 cents.
    expect(monthlyFee(percentage, usd(500_100n))).toEqual(usd(2n));
  });

  it("charges the fixed fee for a month over the limit, whatever the usage", () => {
    expect(monthlyFee(monthlyFeePlan, usd(1_000_001n))).toEqual(usd(4_900n));
    expect(monthlyFee(monthlyFeePlan, usd(90_000_000n))).toEqual(usd(4_900n));
  });

  it("charges nothing for a month under or at the limit", () => {
    expect(monthlyFee(monthlyFeePlan, usd(1_000_000n))).toEqual(usd(0n));
    expect(monthlyFee(monthlyFeePlan, usd(0n))).toEqual(usd(0n));
  });

  it("adds nothing for flat plans, which Stripe charges", () => {
    expect(monthlyFee(flat, usd(9_000_000n))).toEqual(usd(0n));
  });
});
