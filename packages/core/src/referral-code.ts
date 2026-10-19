import { slugify } from "./slug.ts";

/**
 * Referral codes travel in links (?via=code) and in Stripe's
 * client_reference_id, so they use only characters both accept. They're
 * case-insensitive, stored lowercase.
 */
const CODE = /^[a-z0-9][a-z0-9_-]{1,31}$/;

/** The code in its stored form, or null if it can't be one. */
export function normalizeReferralCode(input: string): string | null {
  const code = input.trim().toLowerCase();
  return CODE.test(code) ? code : null;
}

/** A readable first suggestion from the affiliate's name, e.g. "ada-lovelace". */
export function suggestReferralCode(name: string): string {
  const base = slugify(name, 24);
  return base.length >= 2 ? base : "partner";
}

/** The link an affiliate shares: the company's site with ?via=<code>. */
export function referralLink(websiteUrl: string, code: string): string {
  const url = new URL(websiteUrl);
  url.searchParams.set("via", code);
  return url.toString();
}
