import { describe, expect, it } from "vitest";
import { add, applyRate, money, negate, subtract } from "./money.ts";

describe("money", () => {
  it("rejects currency codes that are not uppercase ISO 4217", () => {
    expect(() => money(100n, "usd")).toThrow(TypeError);
    expect(() => money(100n, "US")).toThrow(TypeError);
  });

  it("adds and subtracts within one currency", () => {
    const a = money(1_050n, "USD");
    const b = money(25n, "USD");
    expect(add(a, b)).toEqual(money(1_075n, "USD"));
    expect(subtract(a, b)).toEqual(money(1_025n, "USD"));
  });

  it("refuses to combine different currencies", () => {
    expect(() => add(money(1n, "USD"), money(1n, "EUR"))).toThrow(TypeError);
  });
});

describe("applyRate", () => {
  it("takes a percentage expressed in basis points", () => {
    expect(applyRate(money(4_900n, "USD"), 3_000)).toEqual(
      money(1_470n, "USD"),
    );
  });

  it("rounds half away from zero", () => {
    // 25% of 3 cents is 0.75 → 1; 25% of 2 cents is 0.5 → 1; 0.25 → 0
    expect(applyRate(money(3n, "USD"), 2_500).amount).toBe(1n);
    expect(applyRate(money(2n, "USD"), 2_500).amount).toBe(1n);
    expect(applyRate(money(1n, "USD"), 2_500).amount).toBe(0n);
  });

  it("reverses a refund to exactly the negated commission", () => {
    for (let cents = -5_000n; cents <= 5_000n; cents += 7n) {
      for (const bps of [1, 333, 2_500, 3_000, 6_667, 10_000]) {
        const earned = applyRate(money(cents, "USD"), bps);
        const reversed = applyRate(negate(money(cents, "USD")), bps);
        expect(reversed).toEqual(negate(earned));
      }
    }
  });

  it("rejects fractional or negative rates", () => {
    expect(() => applyRate(money(100n, "USD"), 12.5)).toThrow(RangeError);
    expect(() => applyRate(money(100n, "USD"), -1)).toThrow(RangeError);
  });
});
