import { pageReferralLink, referralLink, TRACKING_PARAMETERS } from "@dop/core";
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

it.each(["partner", "AffiliateID", "campaign[key]"])(
  "sends the generated referral through Checkout despite stale %s values",
  async (parameter) => {
    const site = "https://example.com";
    const target = `/plans?${parameter}=bea&utm_source=été#prix`;
    const link = pageReferralLink({ websiteUrl: site, target, code: "ada" });
    if (!link.ok) throw new Error("Missing page link");
    const clickId = crypto.randomUUID();
    for (const url of [link.url, referralLink(site + target, "ada")]) {
      const codes: string[] = [];
      const page = browser(url, {
        dataReferralParam: parameter,
        dataKey: "ws_test",
        links: ["https://buy.stripe.com/demo"],
        fetch: (path, init) => {
          if (!path.endsWith("/click"))
            return Promise.resolve(new Response(null, { status: 204 }));
          codes.push(JSON.parse(String(init.body)).code);
          return Promise.resolve(
            Response.json({
              clickId,
              expiresAt: new Date(Date.now() + 86400000),
            }),
          );
        },
      });
      const value = await new Promise((resolve) => page.tracker.ready(resolve));
      expect(codes).toEqual(["ada"]);
      expect(value).toBe(clickId);
      expect(page.anchors[0]?.href).toBe(
        `https://buy.stripe.com/demo?client_reference_id=${clickId}`,
      );
      expect(new URL(url).searchParams.get("utm_source")).toBe("été");
      expect(new URL(url).hash).toBe("#prix");
    }
  },
);

it.each([
  ["partner=bea", "bea"],
  ["ref=unrelated&partner=bea", "bea"],
  ["partner=bea&partner=ada", null],
  ["partner=bea&via=ada&via=carol", null],
  ["partner=bea&via=", null],
  ["partner=bea&partner=carol&via=ada", "ada"],
  ["partner=bea&via=ada&deal=carol", null],
])("resolves custom and native parameters in %s", (query, expected) => {
  const page = browser(`https://example.com/?${query}`, {
    dataReferralParam: "partner",
  });
  expect(page.tracker.referral()).toBe(expected);
});
