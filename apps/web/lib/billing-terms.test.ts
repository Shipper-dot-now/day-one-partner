import { describe, expect, it } from "vitest";
import { describeTerms, monthName, monthsFrom } from "./billing-terms.ts";

describe("monthsFrom", () => {
  it("lists this month and the following ones across a year end", () => {
    expect(monthsFrom("2026-11", 4)).toEqual([
      "2026-11",
      "2026-12",
      "2027-01",
      "2027-02",
    ]);
  });
});

describe("monthName", () => {
  it("names the month in full", () => {
    expect(monthName("2026-11")).toBe("November 2026");
  });
});

describe("describeTerms", () => {
  const base = {
    startsMonth: null,
    freeUpTo: { amount: "1000000", currency: "USD" },
    basis: "affiliate_revenue" as const,
    priceId: "price_1",
    savedAt: null,
    savedBy: null,
    monthlyFee: null,
  };

  it("says what a percentage plan charges", () => {
    expect(
      describeTerms({ ...base, model: "percentage", ratePercent: "1.50" }),
    ).toBe(
      "Free up to $10,000.00 of referred revenue a month, then 1.50% of the rest",
    );
  });

  it("says what a monthly-fee plan charges", () => {
    expect(
      describeTerms({
        ...base,
        model: "monthly_fee",
        ratePercent: null,
        monthlyFee: { amount: "4900", currency: "USD" },
      }),
    ).toBe(
      "Free up to $10,000.00 of referred revenue a month, then $49.00 for each month over it",
    );
  });

  it("says when an MRR plan starts charging", () => {
    expect(
      describeTerms({
        ...base,
        basis: "mrr",
        model: "monthly_fee",
        ratePercent: null,
        monthlyFee: { amount: "4900", currency: "USD" },
      }),
    ).toBe(
      "Free up to $10,000.00 MRR, then $49.00 a month from the month after it closes above that",
    );
  });

  it("says when a flat plan charges", () => {
    expect(describeTerms({ ...base, model: "flat", ratePercent: null })).toBe(
      "Free up to $10,000.00 of referred revenue a month, then the flat subscription price",
    );
  });
});
