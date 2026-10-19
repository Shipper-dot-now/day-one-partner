import { describe, expect, it } from "vitest";
import { decideAffiliate } from "./affiliate-status.ts";

describe("decideAffiliate", () => {
  it("approves applicants, and reinstates rejected or suspended affiliates", () => {
    expect(decideAffiliate("pending", "approve")).toBe("approved");
    expect(decideAffiliate("rejected", "approve")).toBe("approved");
    expect(decideAffiliate("suspended", "approve")).toBe("approved");
  });

  it("rejects only applicants and suspends only approved affiliates", () => {
    expect(decideAffiliate("pending", "reject")).toBe("rejected");
    expect(decideAffiliate("approved", "reject")).toBeNull();
    expect(decideAffiliate("approved", "suspend")).toBe("suspended");
    expect(decideAffiliate("pending", "suspend")).toBeNull();
  });

  it("treats repeating a decision as not applicable", () => {
    expect(decideAffiliate("approved", "approve")).toBeNull();
  });
});
