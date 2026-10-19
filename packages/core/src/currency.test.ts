import { describe, expect, it } from "vitest";
import { minorUnitDigits, parseMoney, toDecimalString } from "./currency.ts";
import { money } from "./money.ts";

describe("minorUnitDigits", () => {
  it("knows two-, zero- and three-decimal currencies", () => {
    expect(minorUnitDigits("USD")).toBe(2);
    expect(minorUnitDigits("JPY")).toBe(0);
    expect(minorUnitDigits("KWD")).toBe(3);
  });
});

describe("parseMoney", () => {
  it.each([
    ["25", "USD", 2_500n],
    ["25.5", "USD", 2_550n],
    ["0.01", "USD", 1n],
    [" 1000.00 ", "EUR", 100_000n],
    ["500", "JPY", 500n],
    ["1.234", "KWD", 1_234n],
  ])("reads %s %s exactly", (input, currency, amount) => {
    expect(parseMoney(input, currency)).toEqual(money(amount, currency));
  });

  it.each([
    ["", "USD"],
    ["abc", "USD"],
    ["-5", "USD"],
    ["1,000", "USD"],
    ["1.005", "USD"],
    ["5.5", "JPY"],
    [".5", "USD"],
  ])("rejects %j in %s", (input, currency) => {
    expect(() => parseMoney(input, currency)).toThrow(RangeError);
  });
});

describe("toDecimalString", () => {
  it.each([
    [2_500n, "USD", "25.00"],
    [5n, "USD", "0.05"],
    [0n, "USD", "0.00"],
    [-980n, "USD", "-9.80"],
    [500n, "JPY", "500"],
    [1_234n, "KWD", "1.234"],
    [123_456_789_012_345_678n, "USD", "1234567890123456.78"],
  ])("renders %s %s as %s", (amount, currency, text) => {
    expect(toDecimalString(money(amount, currency))).toBe(text);
  });

  it("round-trips with parseMoney", () => {
    for (const amount of [0n, 1n, 99n, 100n, 123_456n]) {
      const original = money(amount, "USD");
      expect(parseMoney(toDecimalString(original), "USD")).toEqual(original);
    }
  });
});
