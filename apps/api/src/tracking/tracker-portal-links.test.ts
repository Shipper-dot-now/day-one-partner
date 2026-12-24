import { pageReferralLink, TRACKING_PARAMETERS } from "@dop/core";
import { expect, it } from "vitest";
import { browser } from "./fake-browser.ts";

// An affiliate can paste any page of the site into their portal, including
// one with somebody else's referral still in its address.

it.each(TRACKING_PARAMETERS)(
  "credits the affiliate whose portal made the link when the pasted page had ?%s=",
  (parameter) => {
    const link = pageReferralLink({
      websiteUrl: "https://example.com",
      target: `https://example.com/plans?${parameter}=Frank&utm_source=social`,
      code: "ada",
    });
    const url = link.ok ? link.url : "";
    expect(browser(url).tracker.referral()).toBe("ada");
    // Whichever parameter the site told the tracker to prefer.
    expect(
      browser(url, { dataReferralParam: parameter }).tracker.referral(),
    ).toBe("ada");
    expect(new URL(url).searchParams.get("utm_source")).toBe("social");
  },
);
