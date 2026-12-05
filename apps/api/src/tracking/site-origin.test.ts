import { describe, expect, it } from "vitest";
import { onCompanySite } from "./site-origin.ts";

describe("onCompanySite", () => {
  const sites = ["https://www.example.com/pricing"];

  it("takes the website and its subdomains", () => {
    expect(onCompanySite("example.com", sites)).toBe(true);
    expect(onCompanySite("www.example.com", sites)).toBe(true);
    expect(onCompanySite("app.example.com", sites)).toBe(true);
  });

  it("refuses other sites, including look-alikes", () => {
    expect(onCompanySite("evil.com", sites)).toBe(false);
    expect(onCompanySite("example.com.evil.com", sites)).toBe(false);
    expect(onCompanySite("notexample.com", sites)).toBe(false);
    expect(onCompanySite("example.com", [])).toBe(false);
    expect(onCompanySite("example.com", ["not a url"])).toBe(false);
  });
});
