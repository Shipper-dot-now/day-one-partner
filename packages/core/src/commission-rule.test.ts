import { describe, expect, it } from "vitest";
import {
  type CommissionRule,
  commissionRuleProblems,
} from "./commission-rule.ts";
import { money } from "./money.ts";

const once = { type: "once" } as const;

describe("commissionRuleProblems", () => {
  it("accepts typical rules", () => {
    const rules: CommissionRule[] = [
      { reward: { type: "percentage", basisPoints: 2_000 }, duration: once },
      {
        reward: { type: "flat", amount: money(5_000n, "USD") },
        duration: { type: "months", months: 12 },
      },
      {
        reward: { type: "percentage", basisPoints: 10_000 },
        duration: { type: "lifetime" },
      },
    ];
    for (const rule of rules) expect(commissionRuleProblems(rule)).toEqual([]);
  });

  it.each([0, -1, 10_001, 12.5])("rejects a rate of %s basis points", (bps) => {
    expect(
      commissionRuleProblems({
        reward: { type: "percentage", basisPoints: bps },
        duration: once,
      }),
    ).toHaveLength(1);
  });

  it("rejects a flat amount of zero", () => {
    expect(
      commissionRuleProblems({
        reward: { type: "flat", amount: money(0n, "USD") },
        duration: once,
      }),
    ).toHaveLength(1);
  });

  it.each([0, 121, 1.5])("rejects a duration of %s months", (months) => {
    expect(
      commissionRuleProblems({
        reward: { type: "percentage", basisPoints: 2_000 },
        duration: { type: "months", months },
      }),
    ).toHaveLength(1);
  });
});
