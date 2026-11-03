import { describe, expect, it } from "vitest";
import { openingTotals } from "./opening-balances";

const usd = (amount: string) => ({ amount, currency: "USD" });

describe("openingTotals", () => {
  it("adds up owed and held per currency, exactly", () => {
    expect(
      openingTotals([
        { owed: usd("12345"), held: usd("0") },
        { owed: usd("135758"), held: usd("5000") },
        {
          owed: { amount: "900", currency: "EUR" },
          held: { amount: "0", currency: "EUR" },
        },
      ]),
    ).toEqual([
      { owed: usd("148103"), held: usd("5000") },
      {
        owed: { amount: "900", currency: "EUR" },
        held: { amount: "0", currency: "EUR" },
      },
    ]);
  });
});
