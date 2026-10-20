import { describe, expect, it } from "vitest";
import {
  addMonths,
  commissionableAmount,
  commissionFor,
  commissionStatus,
  dueAt,
  reversalFor,
} from "./commission.ts";
import type { CommissionRule } from "./commission-rule.ts";
import { money } from "./money.ts";

const usd = (amount: bigint) => money(amount, "USD");
const day = (iso: string) => new Date(`${iso}T12:00:00Z`);
const fresh = { firstPaidAt: null, commissioned: 0 };

describe("commissionableAmount", () => {
  it("is the tax-free total of a fully paid invoice", () => {
    expect(
      commissionableAmount({
        paid: usd(12_000n),
        total: 12_000n,
        totalExcludingTax: 10_000n,
      }),
    ).toEqual(usd(10_000n));
  });

  it("counts a partly paid invoice in proportion", () => {
    expect(
      commissionableAmount({
        paid: usd(6_000n),
        total: 12_000n,
        totalExcludingTax: 10_000n,
      }),
    ).toEqual(usd(5_000n));
  });

  it("is zero for trials and fully credited invoices", () => {
    expect(
      commissionableAmount({ paid: usd(0n), total: 0n, totalExcludingTax: 0n })
        .amount,
    ).toBe(0n);
    expect(
      commissionableAmount({
        paid: usd(0n),
        total: 4_900n,
        totalExcludingTax: 4_900n,
      }).amount,
    ).toBe(0n);
  });
});

describe("commissionFor", () => {
  const percent: CommissionRule = {
    reward: { type: "percentage", basisPoints: 2_000 },
    duration: { type: "lifetime" },
  };

  it("takes the program's percentage of the payment", () => {
    expect(
      commissionFor({
        rule: percent,
        base: usd(4_900n),
        paidAt: day("2026-10-01"),
        history: fresh,
      }),
    ).toEqual(usd(980n));
  });

  it("pays a flat amount in the reward's own currency", () => {
    const flat: CommissionRule = {
      reward: { type: "flat", amount: money(5_000n, "EUR") },
      duration: { type: "once" },
    };
    expect(
      commissionFor({
        rule: flat,
        base: usd(19_900n),
        paidAt: day("2026-10-01"),
        history: fresh,
      }),
    ).toEqual(money(5_000n, "EUR"));
  });

  it("earns nothing on a zero payment, such as a trial", () => {
    expect(
      commissionFor({
        rule: percent,
        base: usd(0n),
        paidAt: day("2026-10-01"),
        history: fresh,
      }),
    ).toBeNull();
  });

  it("pays only the first payment on one-time programs", () => {
    const once = { ...percent, duration: { type: "once" as const } };
    const later = { firstPaidAt: day("2026-01-01"), commissioned: 1 };
    expect(
      commissionFor({
        rule: once,
        base: usd(4_900n),
        paidAt: day("2026-02-01"),
        history: later,
      }),
    ).toBeNull();
  });

  it("pays within N months of the customer's first payment, then stops", () => {
    const year = {
      ...percent,
      duration: { type: "months" as const, months: 12 },
    };
    const history = { firstPaidAt: day("2026-01-15"), commissioned: 11 };
    const pay = (iso: string) =>
      commissionFor({
        rule: year,
        base: usd(4_900n),
        paidAt: day(iso),
        history,
      });
    expect(pay("2026-12-15")).toEqual(usd(980n));
    expect(pay("2027-01-15")).toBeNull();
  });
});

describe("addMonths", () => {
  it("clamps to the end of shorter months", () => {
    expect(addMonths(day("2026-01-31"), 1).toISOString()).toBe(
      "2026-02-28T12:00:00.000Z",
    );
    expect(addMonths(day("2028-01-31"), 1).toISOString()).toBe(
      "2028-02-29T12:00:00.000Z",
    );
    expect(addMonths(day("2026-11-15"), 3).toISOString()).toBe(
      "2027-02-15T12:00:00.000Z",
    );
  });
});

describe("reversalFor", () => {
  const commission = usd(980n);

  it("reverses everything for a full refund", () => {
    expect(
      reversalFor({
        commission,
        paid: 5_880n,
        refundedBefore: 0n,
        reversedBefore: 0n,
        refundedNow: 5_880n,
      }),
    ).toEqual(usd(980n));
  });

  it("reverses a partial refund in proportion", () => {
    expect(
      reversalFor({
        commission,
        paid: 5_880n,
        refundedBefore: 0n,
        reversedBefore: 0n,
        refundedNow: 2_940n,
      }),
    ).toEqual(usd(490n));
  });

  it("lands exactly on zero after many partial refunds", () => {
    let refunded = 0n;
    let reversed = 0n;
    for (const part of [1_000n, 1_333n, 777n, 2_770n]) {
      const step = reversalFor({
        commission,
        paid: 5_880n,
        refundedBefore: refunded,
        reversedBefore: reversed,
        refundedNow: part,
      });
      refunded += part;
      reversed += step.amount;
    }
    expect(refunded).toBe(5_880n);
    expect(reversed).toBe(980n);
  });

  it("never reverses more than the commission", () => {
    expect(
      reversalFor({
        commission,
        paid: 5_880n,
        refundedBefore: 5_880n,
        reversedBefore: 980n,
        refundedNow: 100n,
      }),
    ).toEqual(usd(0n));
  });
});

describe("commissionStatus", () => {
  const now = day("2026-10-20");
  const base = { review: "clear" as const, net: 980n, now };

  it("is pending during the hold period and due after it", () => {
    expect(
      commissionStatus({ ...base, dueAt: dueAt(day("2026-10-10"), 30) }),
    ).toBe("pending");
    expect(
      commissionStatus({ ...base, dueAt: dueAt(day("2026-09-01"), 30) }),
    ).toBe("due");
  });

  it("reports review outcomes and full reversals", () => {
    const due = dueAt(day("2026-09-01"), 30);
    expect(commissionStatus({ ...base, review: "held", dueAt: due })).toBe(
      "held",
    );
    expect(commissionStatus({ ...base, review: "rejected", dueAt: due })).toBe(
      "rejected",
    );
    expect(commissionStatus({ ...base, net: 0n, dueAt: due })).toBe("reversed");
  });
});
