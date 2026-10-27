import { describe, expect, it } from "vitest";
import { billingStanding, noticesDue } from "./billing-lock.ts";
import { money } from "./money.ts";

const day = (n: number) => new Date(Date.UTC(2026, 9, 1 + n));
const since = day(0);
const unpaidFee = {
  month: "2026-10" as const,
  fee: money(4_900n, "USD"),
  payUrl: "https://invoice.stripe.test/in_1",
  declinedAt: since,
};
const standing = (input: {
  status: string | null;
  problemSince?: Date | null;
  fee?: typeof unpaidFee | null;
  now: Date;
}) =>
  billingStanding({
    subscriptionStatus: input.status,
    problemSince: input.problemSince ?? null,
    unpaidFee: input.fee ?? null,
    now: input.now,
  });

describe("billingStanding", () => {
  it("is fine while the card is paying", () => {
    for (const status of ["active", "trialing"]) {
      expect(standing({ status, now: day(30) })).toBeNull();
    }
  });

  it("locks a workspace that never added a card straight away", () => {
    expect(standing({ status: null, now: day(0) })).toMatchObject({
      problem: "card_needed",
      stage: "locked",
      since: null,
      locksAt: null,
      pausesAt: null,
    });
  });

  it("warns, locks at 7 days, and pauses at 14", () => {
    const at = (n: number) =>
      standing({ status: "past_due", problemSince: since, now: day(n) });
    expect(at(0)).toMatchObject({
      problem: "payment_failed",
      stage: "warning",
      locksAt: day(7),
      pausesAt: day(14),
    });
    expect(at(6)?.stage).toBe("warning");
    expect(at(7)?.stage).toBe("locked");
    expect(at(13)?.stage).toBe("locked");
    expect(at(14)?.stage).toBe("paused");
  });

  it("gives an ended subscription the same grace", () => {
    expect(
      standing({ status: "canceled", problemSince: since, now: day(3) }),
    ).toMatchObject({ problem: "card_needed", stage: "warning" });
  });

  it("shows a declined fee, timed from when it was declined", () => {
    expect(
      standing({ status: "active", fee: unpaidFee, now: day(8) }),
    ).toMatchObject({
      problem: "fee_unpaid",
      stage: "locked",
      fee: { month: "2026-10", payUrl: unpaidFee.payUrl },
    });
  });

  it("runs the clock from the oldest problem", () => {
    const fee = { ...unpaidFee, declinedAt: day(10) };
    expect(
      standing({ status: "past_due", problemSince: since, fee, now: day(11) }),
    ).toMatchObject({ problem: "fee_unpaid", stage: "locked", since });
  });
});

describe("noticesDue", () => {
  it("adds each email as its day comes", () => {
    const at = (n: number) => {
      const found = standing({
        status: "past_due",
        problemSince: since,
        now: day(n),
      });
      return found ? noticesDue(found, day(n)) : [];
    };
    expect(at(0)).toEqual(["failed"]);
    expect(at(5)).toEqual(["failed", "locks_soon"]);
    expect(at(14)).toEqual([
      "failed",
      "locks_soon",
      "locked",
      "pauses_soon",
      "paused",
    ]);
  });

  it("sends nothing for a workspace that never added a card", () => {
    const found = standing({ status: null, now: day(3) });
    expect(found && noticesDue(found, day(3))).toEqual([]);
  });
});
