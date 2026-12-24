import { expect, it } from "vitest";
import { COUNTRIES, countryCode, isBlockedCountry } from "./billing-country.ts";

it("blocks the United Arab Emirates, however it's written, and nowhere else", () => {
  expect(isBlockedCountry("AE")).toBe(true);
  expect(isBlockedCountry(" ae ")).toBe(true);
  expect(COUNTRIES.filter(isBlockedCountry)).toEqual(["AE"]);
  expect(isBlockedCountry(null)).toBe(false);
});

it("reads a country code, and nothing Cloudflare uses for unknown", () => {
  expect(countryCode("fr")).toBe("FR");
  for (const other of ["XX", "T1", "", "FRA", null, undefined, 7]) {
    expect(countryCode(other)).toBeNull();
  }
  expect(new Set(COUNTRIES).size).toBe(249);
});
