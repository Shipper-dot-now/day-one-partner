import { describe, expect, it } from "vitest";
import { commissionFor } from "./commission.ts";
import type { CommissionRule } from "./commission-rule.ts";
import {
  type CommissionTier,
  commissionTierProblems,
  tieredRule,
  tierFor,
} from "./commission-tier.ts";
import { money } from "./money.ts";

const percent: CommissionRule = {
  reward: { type: "percentage", basisPoints: 2_000 },
  duration: { type: "lifetime" },
};
const tiers: CommissionTier[] = [
  { customers: 5, basisPoints: 2_500 },
  { customers: 10, basisPoints: 3_000 },
];

describe("commissionTierProblems", () => {
  it("accepts no tiers and valid ascending tiers", () => {
    expect(commissionTierProblems(percent, null)).toEqual([]);
    expect(commissionTierProblems(percent, tiers)).toEqual([]);
    // A tier may pay less than the base rate; the company decides.
    expect(
      commissionTierProblems(percent, [{ customers: 1, basisPoints: 100 }]),
    ).toEqual([]);
  });

  it("requires a percentage reward", () => {
    const flat: CommissionRule = {
      reward: { type: "flat", amount: money(500n, "USD") },
      duration: { type: "once" },
    };
    expect(commissionTierProblems(flat, tiers)).toEqual([
      "Performance tiers require a percentage commission.",
    ]);
  });

  it("refuses an empty list or too many tiers", () => {
    const many = Array.from({ length: 11 }, (_, index) => ({
      customers: index + 1,
      basisPoints: 2_000,
    }));
    for (const list of [[], many]) {
      expect(commissionTierProblems(percent, list)).toEqual([
        "A program has 1 to 10 tiers.",
      ]);
    }
  });

  it.each([
    [
      [
        { customers: 10, basisPoints: 3_000 },
        { customers: 5, basisPoints: 2_500 },
      ],
    ],
    [
      [
        { customers: 5, basisPoints: 2_500 },
        { customers: 5, basisPoints: 3_000 },
      ],
    ],
  ])("refuses unsorted or duplicate tiers", (list) => {
    expect(commissionTierProblems(percent, list)).toEqual([
      "List tiers from fewest paying customers to most, each at a different number.",
    ]);
  });

  it.each([0, -1, 2.5, 1_000_001])("refuses a tier at %s customers", (n) => {
    expect(
      commissionTierProblems(percent, [{ customers: n, basisPoints: 2_500 }]),
    ).toEqual(["A tier starts at 1 to 1000000 paying customers."]);
  });

  it.each([0, 10_001, 12.5])("refuses a tier at %s basis points", (bps) => {
    expect(
      commissionTierProblems(percent, [{ customers: 3, basisPoints: bps }]),
    ).toEqual(["A tier's percentage must be between 0.01% and 100%."]);
  });

  it("reports each kind of problem once", () => {
    const bad = [
      { customers: 3, basisPoints: 0 },
      { customers: 2, basisPoints: 0 },
      { customers: 1, basisPoints: 0 },
    ];
    expect(commissionTierProblems(percent, bad)).toHaveLength(2);
  });
});

describe("tierFor", () => {
  it.each([
    [0, null],
    [4, null],
    [5, 2_500],
    [9, 2_500],
    [10, 3_000],
    [500, 3_000],
  ])("with %s paying customers pays %s", (customers, basisPoints) => {
    expect(tierFor(tiers, customers)?.basisPoints ?? null).toBe(basisPoints);
  });
});

describe("tieredRule", () => {
  it("keeps the base rule below the first tier and without tiers", () => {
    expect(tieredRule(percent, { tiers, payingCustomers: 4 })).toEqual({
      rule: percent,
      tier: null,
    });
    expect(tieredRule(percent, { tiers: null, payingCustomers: 99 })).toEqual({
      rule: percent,
      tier: null,
    });
  });

  it("swaps in the reached tier's percentage", () => {
    const result = tieredRule(percent, { tiers, payingCustomers: 12 });
    expect(result.tier).toEqual({ customers: 10, basisPoints: 3_000 });
    expect(result.rule.reward).toEqual({
      type: "percentage",
      basisPoints: 3_000,
    });
    expect(result.rule.duration).toEqual(percent.duration);
  });

  it("leaves a flat reward alone", () => {
    const flat: CommissionRule = {
      reward: { type: "flat", amount: money(500n, "USD") },
      duration: { type: "once" },
    };
    expect(tieredRule(flat, { tiers, payingCustomers: 50 }).rule).toBe(flat);
  });

  it("lets the initial rate still decide a customer's first payments", () => {
    const { rule } = tieredRule(
      { ...percent, initialReward: { basisPoints: 5_000, payments: 1 } },
      { tiers, payingCustomers: 10 },
    );
    const base = money(10_000n, "USD");
    const paidAt = new Date("2026-01-01T00:00:00Z");
    const history = { firstPaidAt: null, commissioned: 0 };
    const first = commissionFor({
      rule,
      base,
      paidAt,
      history: { ...history, payments: 0 },
    });
    const later = commissionFor({
      rule,
      base,
      paidAt,
      history: { ...history, payments: 1 },
    });
    expect(first?.amount).toBe(5_000n);
    expect(later?.amount).toBe(3_000n);
  });
});
