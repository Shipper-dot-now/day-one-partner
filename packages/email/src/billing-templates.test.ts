import { describe, expect, it } from "vitest";
import { billingCopy } from "./billing-templates.ts";

const base = {
  kind: "billing" as const,
  problem: "fee_unpaid" as const,
  workspaceName: "Acme",
  amount: "$49.00",
  month: "October 2026",
  locksOn: "3 November 2026",
  pausesOn: "10 November 2026",
  actionUrl: "https://app.example.com/workspaces/ws_1/settings/billing",
};

describe("billingCopy", () => {
  it("tells the owner what's wrong, by when, and what fixes it", () => {
    const copy = billingCopy({ ...base, notice: "failed" });
    expect(copy.introduction).toContain(
      "We couldn't charge $49.00 for October 2026",
    );
    expect(copy.introduction).toContain("by 3 November 2026");
    expect(copy.action).toBe("Pay now");
  });

  it("says held sales are kept once tracking pauses", () => {
    const copy = billingCopy({
      ...base,
      notice: "paused",
      problem: "payment_failed",
    });
    expect(copy.introduction).toContain("Nothing is lost");
    expect(copy.action).toBe("Update your card");
  });

  it("keeps a name with line breaks out of the subject", () => {
    const copy = billingCopy({
      ...base,
      notice: "locked",
      workspaceName: "Acme\nBcc: x@y.z",
    });
    expect(copy.subject).not.toContain("\n");
  });
});
