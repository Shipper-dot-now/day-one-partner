import { describe, expect, it } from "vitest";
import { paidAdSource } from "./paid-ad.ts";

const landing = (query: string, referrer: string | null = null) =>
  paidAdSource({
    landingUrl: `https://acme.example/?via=ada&${query}`,
    referrer,
  });

describe("paidAdSource", () => {
  it("names the network from its ad click ID", () => {
    expect(landing("gclid=Cj0KCQ")).toBe("Google Ads");
    expect(landing("wbraid=abc")).toBe("Google Ads");
    expect(landing("msclkid=1f2e")).toBe("Microsoft Ads");
    expect(landing("ttclid=E.C.P")).toBe("TikTok Ads");
    expect(landing("li_fat_id=9b1c")).toBe("LinkedIn Ads");
    expect(landing("twclid=2abc")).toBe("X Ads");
    expect(landing("ScCid=xyz")).toBe("Snapchat Ads");
  });

  it("spots a paid campaign from its utm_medium", () => {
    expect(landing("utm_source=google&utm_medium=CPC")).toBe(
      "a paid campaign (utm_medium=cpc)",
    );
    expect(landing("utm_medium=paid_social")).toBe(
      "a paid campaign (utm_medium=paid_social)",
    );
  });

  it("spots a visit straight from Google's ad servers", () => {
    expect(landing("", "https://www.googleadservices.com/pagead/aclk?x")).toBe(
      "Google Ads",
    );
    expect(landing("", "https://ad.doubleclick.net/ddm/")).toBe("Google Ads");
  });

  it("leaves ordinary and organic visits alone", () => {
    expect(landing("")).toBeNull();
    expect(landing("fbclid=IwAR0")).toBeNull();
    expect(landing("utm_source=newsletter&utm_medium=email")).toBeNull();
    expect(landing("gclid=")).toBeNull();
    expect(landing("", "https://www.google.com/")).toBeNull();
    expect(landing("", "https://notdoubleclick.net/")).toBeNull();
    expect(paidAdSource({ landingUrl: null, referrer: null })).toBeNull();
    expect(
      paidAdSource({ landingUrl: "not a url", referrer: "nor this" }),
    ).toBeNull();
  });
});
