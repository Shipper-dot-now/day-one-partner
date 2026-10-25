import { describe, expect, it } from "vitest";
import { commissionFor } from "./commission.ts";
import { commissionRuleProblems } from "./commission-rule.ts";
import { money } from "./money.ts";

const rule = {
  reward: { type: "percentage", basisPoints: 2_000 },
  duration: { type: "lifetime" },
  initialReward: { basisPoints: 5_000, payments: 1 },
} as const;

function earn(payments: number, commissioned = 0) {
  return commissionFor({
    rule,
    base: money(10_001n, "USD"),
    paidAt: new Date("2026-01-02T00:00:00Z"),
    history: { firstPaidAt: null, commissioned, payments },
  });
}

describe("initial payment rates", () => {
  it("uses the initial rate through its last payment, then the recurring rate", () => {
    expect(earn(0)?.amount).toBe(5_001n);
    expect(earn(1)?.amount).toBe(2_000n);
    expect(earn(100)?.amount).toBe(2_000n);
  });

  it("counts successful payments independently of earned commissions", () => {
    expect(earn(4, 0)?.amount).toBe(2_000n);
    expect(earn(0, 4)?.amount).toBe(5_001n);
  });

  it("requires verified payment progression", () => {
    expect(() =>
      commissionFor({
        rule,
        base: money(10_000n, "USD"),
        paidAt: new Date(),
        history: { firstPaidAt: null, commissioned: 0 },
      }),
    ).toThrow("payment history");
    expect(() => earn(-1)).toThrow("payment history");
  });

  it("validates both rates and a whole positive payment count", () => {
    expect(commissionRuleProblems(rule)).toEqual([]);
    expect(
      commissionRuleProblems({
        ...rule,
        initialReward: { basisPoints: 0, payments: 0 },
      }),
    ).toHaveLength(2);
    expect(
      commissionRuleProblems({
        ...rule,
        reward: { type: "flat", amount: money(100n, "USD") },
      }),
    ).toHaveLength(1);
    expect(
      commissionRuleProblems({ ...rule, duration: { type: "once" } }),
    ).toHaveLength(1);
  });
});
