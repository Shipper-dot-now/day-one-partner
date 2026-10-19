import { normalizeReferralCode } from "./referral-code.ts";

/**
 * Crawlers, link previews and headless browsers that load pages without a
 * person behind them. Their visits aren't clicks.
 */
const BOT =
  /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|whatsapp|headless|lighthouse|pingdom|curl|wget|python-requests|go-http-client|^$/i;

export function isLikelyBot(userAgent: string | null): boolean {
  return BOT.test(userAgent ?? "");
}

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
  const code = normalizeReferralCode(trimmed);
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
