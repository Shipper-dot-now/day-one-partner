import { describe, expect, it } from "vitest";
import {
  basisPointsToPercent,
  describeCommission,
  percentToBasisPoints,
} from "./commission.ts";

describe("percentToBasisPoints", () => {
  it.each([
    ["20", 2_000],
    ["12.5", 1_250],
    ["0.01", 1],
    ["100", 10_000],
    [" 7 ", 700],
  ])("reads %s%% as %d basis points", (input, bps) => {
    expect(percentToBasisPoints(input)).toBe(bps);
  });

  it.each(["", "abc", "-5", "1.234", "1,5", "1000"])("rejects %j", (input) => {
    expect(percentToBasisPoints(input)).toBeNull();
  });

  it("round-trips with basisPointsToPercent", () => {
    for (const bps of [1, 10, 99, 100, 1_250, 2_000, 3_333, 10_000]) {
      expect(percentToBasisPoints(basisPointsToPercent(bps))).toBe(bps);
    }
  });
});

describe("describeCommission", () => {
  it("describes percentage rules by duration", () => {
    const reward = { type: "percentage", basisPoints: 2_000 } as const;
    expect(describeCommission({ reward, duration: { type: "once" } })).toBe(
      "20% of the first payment",
    );
    expect(
      describeCommission({ reward, duration: { type: "months", months: 12 } }),
    ).toBe("20% of every payment for 12 months");
    expect(describeCommission({ reward, duration: { type: "lifetime" } })).toBe(
      "20% of every payment, for as long as the customer pays",
    );
  });

  it("formats flat rewards from minor units", () => {
    expect(
      describeCommission({
        reward: { type: "flat", amount: { amount: "5000", currency: "USD" } },
        duration: { type: "once" },
      }),
    ).toMatch(/50\.00 of the first payment$/);
  });
});

it("distinguishes successful payments for the rate from commissioned payments for duration", () => {
  expect(
    describeCommission({
      reward: { type: "percentage", basisPoints: 2000 },
      initialReward: { basisPoints: 5000, payments: 1 },
      duration: { type: "months", months: 1 },
    }),
  ).toBe(
    "50% of the first successful payment, then 20% of each later payment, for one month from the first payment that earns commission",
  );
});
