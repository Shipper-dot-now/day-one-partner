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

/**
 * Codes brought from another platform may be one character, start with a
 * hyphen or underscore, or run longer than ours: up to 64 characters, the
 * most the tracking script passes on.
 */
export function normalizeTrackingCode(input: string): string | null {
  const code = input.trim().toLowerCase();
  return /^[a-z0-9_-]{1,64}$/.test(code) ? code : null;
}

/** A readable first suggestion from the affiliate's name, e.g. "ada-lovelace". */
export function suggestReferralCode(name: string): string {
  const base = slugify(name, 24);
  return base.length >= 2 ? base : "partner";
}

/**
 * The link parameters the tracking script reads an affiliate's code from
 * (apps/api/src/tracking/tracker.js keeps the same list; a test checks):
 * every one FirstPromoter, Tolt and Rewardful read, so an affiliate's link
 * from any of them keeps working.
 */
export const TRACKING_PARAMETERS = [
  "fpr",
  "via",
  "fp_ref",
  "deal",
  "ref",
  "_from",
  "_by",
  "_go",
  "_get",
  "a",
  "tolt",
  "aff",
  "lmref",
  "tap_s",
  "afmc",
  "f2f-ref",
  "join",
  "ali",
] as const;

/**
 * Puts the affiliate's code on a URL as ?via=. Every other parameter the
 * tracker reads a code from goes: one left there would credit someone else
 * (a site can name any of them in data-referral-param), or nobody, since
 * the tracker ignores links whose parameters disagree.
 */
function withCode(url: URL, code: string): string {
  for (const parameter of TRACKING_PARAMETERS)
    url.searchParams.delete(parameter);
  url.searchParams.set("via", code);
  return url.toString();
}

/** The link an affiliate shares: the company's site with ?via=<code>. */
export function referralLink(websiteUrl: string, code: string): string {
  return withCode(new URL(websiteUrl), code);
}

export type PageLink =
  | { ok: true; url: string }
  | { ok: false; reason: "invalid_url" | "other_site" };

const bareHost = (host: string) => host.toLowerCase().replace(/^www\./, "");

/** "/pricing", "acme.com/pricing" or a full URL, as a URL; null if none. */
function parseTarget(target: string, websiteUrl: string): URL | null {
  const trimmed = target.trim();
  if (!trimmed) return null;
  try {
    if (trimmed.startsWith("/")) return new URL(trimmed, websiteUrl);
    // A scheme of its own ("https:", "ftp:"), not a port ("acme.com:8080").
    const hasScheme = /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(trimmed);
    const scheme = new URL(websiteUrl).protocol;
    return new URL(hasScheme ? trimmed : `${scheme}//${trimmed}`);
  } catch {
    return null;
  }
}

/**
 * A referral link to any page of the company's site (or its subdomains,
 * which share the tracking cookie): the page with ?via=<code>. Any referral
 * parameter already on it is replaced.
 */
export function pageReferralLink(input: {
  websiteUrl: string;
  target: string;
  code: string;
}): PageLink {
  const url = parseTarget(input.target, input.websiteUrl);
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) {
    return { ok: false, reason: "invalid_url" };
  }
  const website = new URL(input.websiteUrl);
  const site = bareHost(website.hostname);
  const host = bareHost(url.hostname);
  if (host !== site && !host.endsWith(`.${site}`)) {
    return { ok: false, reason: "other_site" };
  }
  // Never downgrade an https site's links, and never pass on credentials
  // ("user:pass@") or links that look like another site's.
  if (website.protocol === "https:") url.protocol = "https:";
  url.username = "";
  url.password = "";
  return { ok: true, url: withCode(url, input.code) };
}
