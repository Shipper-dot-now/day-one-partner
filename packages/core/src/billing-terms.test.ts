import { describe, expect, it } from "vitest";
import type { BillingMonth } from "./billing.ts";
import {
  type BillingTerms,
  type BillingTermsVersion,
  termsChangeProblem,
  termsForMonth,
} from "./billing-terms.ts";
import { money } from "./money.ts";

const usd = (dollars: bigint) => money(dollars * 100n, "USD");
const flat = (dollars: bigint, priceId = "price_flat"): BillingTerms => ({
  plan: { model: "flat", freeUpTo: usd(dollars) },
  basis: "affiliate_revenue",
  priceId,
});
const percentage = (dollars: bigint, basisPoints = 100): BillingTerms => ({
  plan: { model: "percentage", freeUpTo: usd(dollars), basisPoints },
  basis: "affiliate_revenue",
  priceId: "price_zero",
});
const saved = (
  terms: BillingTerms,
  startsMonth: BillingMonth,
  createdAt = new Date("2026-10-01T00:00:00Z"),
): BillingTermsVersion => ({ ...terms, startsMonth, createdAt });

describe("termsForMonth", () => {
  it("uses the install's defaults until terms are saved", () => {
    expect(termsForMonth([], "2026-10", flat(5000n))).toEqual(flat(5000n));
    expect(termsForMonth([], "2026-10", null)).toBeNull();
  });

  it("uses the latest terms started by the month, never later ones", () => {
    const versions = [
      saved(percentage(10_000n), "2026-11"),
      saved(percentage(20_000n), "2027-01"),
    ];
    expect(termsForMonth(versions, "2026-10", flat(5000n))).toEqual(
      flat(5000n),
    );
    expect(termsForMonth(versions, "2026-12", null)).toEqual(
      percentage(10_000n),
    );
    expect(termsForMonth(versions, "2027-03", null)).toEqual(
      percentage(20_000n),
    );
  });

  it("lets the newest save for the same month win, whatever the order", () => {
    const versions = [
      saved(percentage(10_000n), "2026-11", new Date("2026-10-02")),
      saved(percentage(7500n), "2026-11", new Date("2026-10-03")),
      saved(percentage(9000n), "2026-11", new Date("2026-10-01")),
    ];
    expect(termsForMonth(versions, "2026-11", null)).toEqual(percentage(7500n));
  });

  it("keeps a scheduled change when an earlier month is saved later", () => {
    const versions = [
      saved(percentage(20_000n), "2026-12", new Date("2026-10-02")),
      saved(percentage(10_000n), "2026-11", new Date("2026-10-05")),
    ];
    expect(termsForMonth(versions, "2026-12", null)).toEqual(
      percentage(20_000n),
    );
  });
});

describe("termsChangeProblem", () => {
  const thisMonth = "2026-10";

  it("never changes a month that has passed", () => {
    expect(
      termsChangeProblem({
        startsMonth: "2026-09",
        thisMonth,
        current: percentage(5000n),
        next: percentage(10_000n),
      }),
    ).toBe("month_passed");
  });

  it("lets a percentage plan's limit or rate change from this month", () => {
    expect(
      termsChangeProblem({
        startsMonth: thisMonth,
        thisMonth,
        current: percentage(5000n),
        next: percentage(10_000n, 150),
      }),
    ).toBeNull();
  });

  it("waits for next month to switch between flat and percentage", () => {
    const switching = { current: flat(5000n), next: percentage(5000n) };
    expect(
      termsChangeProblem({ startsMonth: thisMonth, thisMonth, ...switching }),
    ).toBe("model_switch_this_month");
    expect(
      termsChangeProblem({ startsMonth: "2026-11", thisMonth, ...switching }),
    ).toBeNull();
  });

  it("lets billing start this month when nothing was in force", () => {
    expect(
      termsChangeProblem({
        startsMonth: thisMonth,
        thisMonth,
        current: null,
        next: flat(5000n),
      }),
    ).toBeNull();
  });
});
