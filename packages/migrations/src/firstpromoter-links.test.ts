import { describe, expect, it } from "vitest";
import {
  firstPromoterLinks,
  firstPromoterParameter,
} from "./firstpromoter-links.ts";

const parameters = [
  "fpr",
  "via",
  "fp_ref",
  "deal",
  "ref",
  "_from",
  "_by",
  "_go",
];

describe("FirstPromoter referral links", () => {
  it.each(parameters)("recognizes the %s campaign parameter", (parameter) => {
    expect(
      firstPromoterParameter(`https://merchant.example/?${parameter}=ada`),
    ).toBe(parameter);
  });

  it.each([
    "https://merchant.example/?via=ada&deal=sam",
    "https://merchant.example/?via=ada&via=sam",
    "https://merchant.example/?via=",
    "https://merchant.example/?via=ada&deal=",
  ])("rejects ambiguous or empty referral values in %s", (url) => {
    expect(() => firstPromoterParameter(url)).toThrow(
      "one unambiguous supported referral code",
    );
  });

  it("reads a code repeated in the same parameter as one code", () => {
    expect(
      firstPromoterParameter("https://merchant.example/?deal=ada&deal=ada"),
    ).toBe("deal");
  });

  it("retains URLs using different documented parameters", () => {
    const result = firstPromoterLinks({
      default_campaign: "main",
      default_referral_link: "https://merchant.example/?fpr=ada",
      all_referral_links: JSON.stringify([
        { campaign: "main", url: "https://merchant.example/?_go=ada-vip" },
        { campaign: "main", url: "https://merchant.example/?fp_ref=ada-plus" },
      ]),
    });

    expect(result).toEqual({
      urls: [
        "https://merchant.example/?fpr=ada",
        "https://merchant.example/?_go=ada-vip",
        "https://merchant.example/?fp_ref=ada-plus",
      ],
      codes: ["ada", "ada-vip", "ada-plus"],
    });
  });

  it("rejects a duplicated key even when its values match", () => {
    expect(() =>
      firstPromoterLinks({
        default_referral_link: "https://merchant.example/?_from=ada&_from=ada",
      }),
    ).toThrow("one unambiguous supported referral code");
  });

  it("uses the default campaign parameter on additional links with unrelated query values", () => {
    const url = "https://merchant.example/pricing?ref=unrelated&deal=ada";
    expect(
      firstPromoterLinks({
        default_campaign: "main",
        default_referral_link: "https://merchant.example/?deal=ada",
        all_referral_links: JSON.stringify([{ campaign: "main", url }]),
      }),
    ).toEqual({
      urls: ["https://merchant.example/?deal=ada", url],
      codes: ["ada"],
    });
  });
});
