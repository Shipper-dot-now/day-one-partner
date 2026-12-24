import { describe, expect, it } from "vitest";
import {
  normalizeReferralCode,
  normalizeTrackingCode,
  pageReferralLink,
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

  it("replaces a ref the site address already carries", () => {
    expect(referralLink("https://acme.com/?ref=partner", "ada")).toBe(
      "https://acme.com/?via=ada",
    );
  });
});

describe("pageReferralLink", () => {
  const link = (target: string, websiteUrl = "https://www.acme.com") =>
    pageReferralLink({ websiteUrl, target, code: "ada" });

  it.each([
    ["/pricing", "https://www.acme.com/pricing?via=ada"],
    [
      "https://acme.com/blog/post#intro",
      "https://acme.com/blog/post?via=ada#intro",
    ],
    ["acme.com/pricing?plan=pro", "https://acme.com/pricing?plan=pro&via=ada"],
    ["https://app.acme.com/signup", "https://app.acme.com/signup?via=ada"],
    ["acme.com:8080/docs", "https://acme.com:8080/docs?via=ada"],
    ["https://acme.com/?ref=jane&via=sam", "https://acme.com/?via=ada"],
    [
      "https://acme.com/plans?deal=Frank&utm_source=social",
      "https://acme.com/plans?utm_source=social&via=ada",
    ],
    ["https://acme.com/?fpr=x&fp_ref=y&aff=z", "https://acme.com/?via=ada"],
  ])("links %s", (target, expected) => {
    expect(link(target)).toEqual({ ok: true, url: expected });
  });

  it.each([
    "https://evil.com/acme.com",
    "https://notacme.com",
    "https://acme.com.evil.io",
  ])("refuses another site: %s", (target) => {
    expect(link(target)).toEqual({ ok: false, reason: "other_site" });
  });

  it("keeps an https site's links on https", () => {
    expect(link("http://acme.com/pricing")).toEqual({
      ok: true,
      url: "https://acme.com/pricing?via=ada",
    });
  });

  it("drops credentials from the link", () => {
    expect(link("https://login.bank.com@acme.com/")).toEqual({
      ok: true,
      url: "https://acme.com/?via=ada",
    });
  });

  it("uses the site's own scheme when none is given", () => {
    expect(link("localhost:8080/pricing", "http://localhost:8080")).toEqual({
      ok: true,
      url: "http://localhost:8080/pricing?via=ada",
    });
  });

  it.each(["", "   ", "javascript:alert(1)", "ftp://acme.com/file"])(
    "refuses %j",
    (target) => {
      expect(link(target)).toEqual({ ok: false, reason: "invalid_url" });
    },
  );
});

describe("normalizeTrackingCode", () => {
  it.each(["a", "-ada", "_ada", "x".repeat(32), "x".repeat(64)])(
    "accepts existing legacy code %j",
    (code) => {
      expect(normalizeTrackingCode(code.toUpperCase())).toBe(code);
    },
  );
  it.each(["", "ada lovelace", "ada.l", "x".repeat(65), "über"])(
    "rejects unsafe code %j",
    (code) => {
      expect(normalizeTrackingCode(code)).toBeNull();
    },
  );
});
