import { slugify } from "@dop/core";

/** Affiliate tools a company can switch from, as the import page names them. */
export const SWITCH_SOURCES = [
  { value: "rewardful", label: "Rewardful" },
  { value: "firstpromoter", label: "FirstPromoter" },
  { value: "tolt", label: "Tolt" },
  { value: "dub", label: "Dub" },
] as const;

export type SwitchSource = (typeof SWITCH_SOURCES)[number]["value"];

/**
 * A website as people type it ("acme.com", "https://acme.com/pricing") as
 * the origin a program needs, or null when it isn't a usable web address.
 */
export function websiteFrom(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  const withScheme = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  if (!URL.canParse(withScheme)) return null;
  const url = new URL(withScheme);
  if (!url.hostname.includes(".") && url.hostname !== "localhost") return null;
  return url.origin;
}

/**
 * The program's sign-up address from the company's name ("Acme Inc." →
 * "acme-inc"), padded when the name is too short to make one.
 */
export function programSlugFrom(company: string): string {
  const slug = slugify(company, 40);
  return slug.length >= 3 ? slug : `${slug || "program"}-partners`;
}

/** A second choice when the first is taken: "acme-inc-4f2a". */
export function withSuffix(slug: string): string {
  return `${slug}-${crypto.randomUUID().slice(0, 4)}`;
}
