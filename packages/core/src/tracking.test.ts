import { describe, expect, it } from "vitest";
import { clickToKeep, isLikelyBot, parseReferralToken } from "./tracking.ts";

describe("isLikelyBot", () => {
  it.each([
    "Mozilla/5.0 (compatible; Googlebot/2.1)",
    "facebookexternalhit/1.1",
    "Slackbot-LinkExpanding 1.0",
    "Mozilla/5.0 HeadlessChrome/120.0",
    "curl/8.4.0",
    "",
  ])("flags %j", (agent) => {
    expect(isLikelyBot(agent)).toBe(true);
  });

  it("lets real browsers through", () => {
    expect(
      isLikelyBot(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 Safari/605.1.15",
      ),
    ).toBe(false);
  });

  it("treats a missing user agent as a bot", () => {
    expect(isLikelyBot(null)).toBe(true);
  });
});

describe("parseReferralToken", () => {
  it("reads click ids", () => {
    expect(parseReferralToken("0192F3B4-5C6D-7E8F-9A0B-1C2D3E4F5A6B")).toEqual({
      kind: "click",
      clickId: "0192f3b4-5c6d-7e8f-9a0b-1c2d3e4f5a6b",
    });
  });

  it("falls back to affiliate codes", () => {
    expect(parseReferralToken(" Ada-Lovelace ")).toEqual({
      kind: "code",
      code: "ada-lovelace",
    });
  });

  it.each(["a", "-ada", "_ada"])("reads legacy imported code %j", (code) => {
    expect(parseReferralToken(code)).toEqual({ kind: "code", code });
  });

  it.each([null, undefined, "", "   ", "not a code!"])(
    "ignores %j",
    (value) => {
      expect(parseReferralToken(value)).toBeNull();
    },
  );
});

describe("clickToKeep", () => {
  const day = (n: number) => new Date(Date.UTC(2026, 9, 1 + n));
  const current = { id: "first", at: day(0) };
  const fresh = { id: "second", at: day(10) };

  it("keeps the newest click on last-click programs", () => {
    expect(
      clickToKeep({
        attribution: "last_click",
        cookieDays: 60,
        current,
        fresh,
      }),
    ).toBe("second");
  });

  it("keeps the earlier click on first-click programs while it's live", () => {
    expect(
      clickToKeep({
        attribution: "first_click",
        cookieDays: 60,
        current,
        fresh,
      }),
    ).toBe("first");
  });

  it("moves on once the earlier click has expired", () => {
    expect(
      clickToKeep({
        attribution: "first_click",
        cookieDays: 7,
        current,
        fresh,
      }),
    ).toBe("second");
  });

  it("takes the new click when there's nothing to keep", () => {
    expect(
      clickToKeep({
        attribution: "first_click",
        cookieDays: 60,
        current: null,
        fresh,
      }),
    ).toBe("second");
  });
});
