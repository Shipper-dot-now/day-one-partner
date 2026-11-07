import { describe, expect, it } from "vitest";
import { commissionStatus, reversalFor } from "./commission.ts";
import {
  adjustedCommission,
  adjustmentProblem,
} from "./commission-adjustment.ts";
import { money } from "./money.ts";

const due = new Date("2026-10-01T00:00:00Z");
const before = new Date("2026-09-01T00:00:00Z");

describe("adjustmentProblem", () => {
  it("allows raising or lowering what's left, down to exactly zero", () => {
    expect(
      adjustmentProblem({ review: "clear", net: 1000n, change: 250n }),
    ).toBeNull();
    expect(
      adjustmentProblem({ review: "held", net: 1000n, change: -1000n }),
    ).toBeNull();
  });

  it("refuses to take a commission below zero", () => {
    expect(
      adjustmentProblem({ review: "clear", net: 1000n, change: -1001n }),
    ).toBe("below_zero");
    // Refunds already took 600 of it: only 400 is left to lower.
    expect(
      adjustmentProblem({ review: "clear", net: 400n, change: -500n }),
    ).toBe("below_zero");
  });

  it("refuses rejected commissions and empty changes", () => {
    expect(
      adjustmentProblem({ review: "rejected", net: 0n, change: 100n }),
    ).toBe("rejected");
    expect(adjustmentProblem({ review: "clear", net: 100n, change: 0n })).toBe(
      "zero",
    );
  });
});

describe("commissions with adjustments", () => {
  it("keep their status from the net, adjustments included", () => {
    const base = { review: "clear" as const, dueAt: due };
    // Earned 1000, adjusted up by 200: still pending until due, then due.
    expect(commissionStatus({ ...base, net: 1200n, now: before })).toBe(
      "pending",
    );
    expect(commissionStatus({ ...base, net: 1200n, now: due })).toBe("due");
    // Adjusted down to nothing: nothing is owed on it.
    expect(commissionStatus({ ...base, net: 0n, now: before })).toBe(
      "reversed",
    );
    // A held commission stays held whatever it's adjusted to.
    expect(
      commissionStatus({ ...base, review: "held", net: 1500n, now: due }),
    ).toBe("held");
  });

  it("are taken back in full by a full refund", () => {
    const commission = money(
      adjustedCommission({ earned: 1000n, adjustments: 200n }),
      "USD",
    );
    expect(
      reversalFor({
        commission,
        paid: 5000n,
        refundedBefore: 0n,
        reversedBefore: 0n,
        refundedNow: 5000n,
      }),
    ).toEqual(money(1200n, "USD"));
    // Half the sale refunded takes back half the adjusted commission.
    expect(
      reversalFor({
        commission,
        paid: 5000n,
        refundedBefore: 0n,
        reversedBefore: 0n,
        refundedNow: 2500n,
      }),
    ).toEqual(money(600n, "USD"));
  });

  it("never count below zero", () => {
    expect(adjustedCommission({ earned: 1000n, adjustments: -1000n })).toBe(0n);
    expect(adjustedCommission({ earned: 1000n, adjustments: -300n })).toBe(
      700n,
    );
  });
});
