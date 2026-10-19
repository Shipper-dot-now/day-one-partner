import { describe, expect, it } from "vitest";
import {
  normalizeReferralCode,
  referralLink,
  suggestReferralCode,
} from "./referral-code.ts";

describe("normalizeReferralCode", () => {
  it("stores codes lowercase", () => {
    expect(normalizeReferralCode(" Ada-Lovelace ")).toBe("ada-lovelace");
    expect(normalizeReferralCode("jane_2")).toBe("jane_2");
  });

  it.each(["a", "-ada", "ada lovelace", "ada.l", "x".repeat(33), "über"])(
    "rejects %j",
    (input) => {
      expect(normalizeReferralCode(input)).toBeNull();
    },
  );
});

describe("suggestReferralCode", () => {
  it("builds a readable code from a name", () => {
    expect(suggestReferralCode("Ada Lovelace")).toBe("ada-lovelace");
    expect(suggestReferralCode("Zoë O'Brien")).toBe("zoe-o-brien");
  });

  it("falls back when the name has nothing usable", () => {
    expect(suggestReferralCode("李")).toBe("partner");
  });

  it("always suggests a valid code", () => {
    for (const name of ["A", "  --  ", "Very ".repeat(20), "x-y"]) {
      expect(normalizeReferralCode(suggestReferralCode(name))).not.toBeNull();
    }
  });
});

describe("referralLink", () => {
  it("adds ?via= to the company's site", () => {
    expect(referralLink("https://acme.com", "ada")).toBe(
      "https://acme.com/?via=ada",
    );
  });

  it("keeps the site's own path and query", () => {
    expect(referralLink("https://acme.com/pricing?plan=pro", "ada")).toBe(
      "https://acme.com/pricing?plan=pro&via=ada",
    );
  });
});
