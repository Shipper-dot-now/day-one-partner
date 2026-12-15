import { normalizeTrackingCode } from "./referral-code.ts";

/**
 * Crawlers, link previews and headless browsers that load pages without a
 * person behind them. Their visits aren't clicks.
 */
const BOT =
  /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|whatsapp|headless|lighthouse|pingdom|curl|wget|python-requests|go-http-client|^$/i;

export function isLikelyBot(userAgent: string | null): boolean {
  return BOT.test(userAgent ?? "");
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

const CLICK_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * What a referral value found on a Stripe checkout or customer points to:
 * a recorded click (what the tracking script stores) or, when the script
 * couldn't reach us, the affiliate's code itself.
 */
export type ReferralToken =
  | { kind: "click"; clickId: string }
  | { kind: "code"; code: string };

export function parseReferralToken(
  value: string | null | undefined,
): ReferralToken | null {
  const trimmed = value?.trim().toLowerCase();
  if (!trimmed) return null;
  if (CLICK_ID.test(trimmed)) return { kind: "click", clickId: trimmed };
  const code = normalizeTrackingCode(trimmed);
  return code ? { kind: "code", code } : null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Which click the visitor's browser should remember after a new one. Last
 * click (the default) always takes the new one; first click keeps the
 * earlier click while it's still within the program's cookie window.
 */
export function clickToKeep(input: {
  attribution: "first_click" | "last_click";
  cookieDays: number;
  current: { id: string; at: Date } | null;
  fresh: { id: string; at: Date };
}): string {
  const { attribution, cookieDays, current, fresh } = input;
  if (attribution === "last_click" || !current) return fresh.id;
  const age = fresh.at.getTime() - current.at.getTime();
  return age <= cookieDays * DAY_MS ? current.id : fresh.id;
}
