import { describe, expect, it } from "vitest";
import { type HandoffFacts, handoffCheck } from "./setup-check-handoff.ts";

const NOW = new Date("2026-12-08T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

const check = (handoff: Partial<HandoffFacts>) =>
  handoffCheck({
    now: NOW,
    handoff: {
      clicks: 0,
      credited: 0,
      lastCreditedAt: null,
      oldPlatformKeys: [],
      ...handoff,
    },
  });

describe("handoffCheck", () => {
  it("passes once a referred customer is credited", () => {
    expect(
      check({ clicks: 40, credited: 3, lastCreditedAt: daysAgo(2) }),
    ).toMatchObject({
      status: "pass",
      detail:
        "3 customers credited from referrals in the last 30 days, the last 2 days ago.",
    });
  });

  it("names the old platform's keys a checkout still passes", () => {
    const result = check({
      clicks: 3,
      oldPlatformKeys: [
        { key: "fprom_ref", platform: "FirstPromoter" },
        { key: "tolt_referral", platform: "Tolt" },
      ],
    });
    expect(result).toMatchObject({
      status: "warn",
      title: "Your checkout still passes your old platform's referral",
      fix: "test_purchase",
    });
    expect(result?.detail).toContain(
      "carry fprom_ref (FirstPromoter) and tolt_referral (Tolt)",
    );
  });

  it("warns when plenty of clicks credit no customer", () => {
    expect(check({ clicks: 83 })).toMatchObject({
      status: "warn",
      title: "No referred customer credited yet",
    });
  });

  it("stays quiet with no clicks or too few to tell", () => {
    expect(check({ clicks: 0 })).toBeNull();
    expect(check({ clicks: 19 })).toBeNull();
  });
});
