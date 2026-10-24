import { describe, expect, it } from "vitest";
import { programSlugFrom, websiteFrom, withSuffix } from "./onboarding.ts";

describe("websiteFrom", () => {
  it("accepts addresses the way people type them", () => {
    expect(websiteFrom("acme.com")).toBe("https://acme.com");
    expect(websiteFrom(" https://www.acme.com/pricing ")).toBe(
      "https://www.acme.com",
    );
    expect(websiteFrom("http://localhost:4000")).toBe("http://localhost:4000");
  });

  it("refuses what isn't a website", () => {
    expect(websiteFrom("")).toBeNull();
    expect(websiteFrom("acme")).toBeNull();
    expect(websiteFrom("not a url")).toBeNull();
  });
});

describe("programSlugFrom", () => {
  it("makes a sign-up address from the company name", () => {
    expect(programSlugFrom("Acme Inc.")).toBe("acme-inc");
    expect(programSlugFrom("Café Ünïcode")).toBe("cafe-unicode");
  });

  it("pads names too short for an address", () => {
    expect(programSlugFrom("X")).toBe("x-partners");
    expect(programSlugFrom("!!")).toBe("program-partners");
  });

  it("offers a second choice with a short suffix", () => {
    expect(withSuffix("acme")).toMatch(/^acme-[0-9a-f]{4}$/);
  });
});
