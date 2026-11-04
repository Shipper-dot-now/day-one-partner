import { describe, expect, it } from "vitest";
import { openingTotals } from "./opening-balances";

const usd = (amount: string) => ({ amount, currency: "USD" });
const eur = (amount: string) => ({ amount, currency: "EUR" });

describe("openingTotals", () => {
  it("adds up owed, pending and held per currency, exactly", () => {
    expect(
      openingTotals([
        { owed: usd("12345"), pending: usd("0"), held: usd("0") },
        { owed: usd("135758"), pending: usd("2970"), held: usd("5000") },
        { owed: eur("900"), pending: eur("0"), held: eur("0") },
      ]),
    ).toEqual([
      { owed: usd("148103"), pending: usd("2970"), held: usd("5000") },
      { owed: eur("900"), pending: eur("0"), held: eur("0") },
    ]);
  });
});
