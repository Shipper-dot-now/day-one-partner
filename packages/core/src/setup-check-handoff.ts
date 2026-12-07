/**
 * "Check my setup": whether referred visitors become credited customers,
 * the step a script and a Stripe connection can't show. The script records
 * clicks, but a sale is credited only when the company's own checkout code
 * passes the referral to Stripe (or records the sign-up), and nothing else
 * notices when it doesn't. Kept apart from setup-check.ts, which runs it.
 */

export type HandoffFacts = {
  /** Referral clicks recorded in the last 30 days. */
  clicks: number;
  /**
   * Customers credited in the last 30 days through what the company's site
   * passes on (a checkout, metadata, a sign-up or a discount code), not by
   * import or by hand.
   */
  credited: number;
  lastCreditedAt: Date | null;
  /**
   * Another affiliate platform's referral keys seen on recent Stripe
   * checkouts, customers or subscriptions, by platform name.
   */
  oldPlatformKeys: { platform: string; key: string }[];
};

/**
 * Stripe metadata keys other affiliate platforms' checkout integrations
 * add, by key: seeing one means the company's checkout still passes that
 * platform's referral rather than ours.
 */
export const OLD_PLATFORM_KEYS: Readonly<Record<string, string>> = {
  fprom_ref: "FirstPromoter",
  fprom_tid: "FirstPromoter",
  fp_ref: "FirstPromoter",
  fp_tid: "FirstPromoter",
  tolt_referral: "Tolt",
};

type HandoffCheck = {
  id: "referral_handoff";
  status: "pass" | "warn";
  title: string;
  detail: string;
  fix: "test_purchase" | null;
};

/** Clicks before a missing handoff is worth a warning: a few may not buy. */
const CLICKS_WORTH_WARNING = 20;

const DAY_MS = 24 * 60 * 60 * 1000;

function since(now: Date, then: Date): string {
  const days = Math.floor((now.getTime() - then.getTime()) / DAY_MS);
  if (days < 1) return "today";
  return days === 1 ? "yesterday" : `${days} days ago`;
}

/** "fprom_ref (FirstPromoter) and tolt_referral (Tolt)" */
function keyList(keys: HandoffFacts["oldPlatformKeys"]): string {
  const named = keys.map(({ key, platform }) => `${key} (${platform})`);
  return named.length > 1
    ? `${named.slice(0, -1).join(", ")} and ${named.at(-1)}`
    : (named[0] ?? "");
}

/**
 * Whether referred visitors are being credited: passes once one is, warns
 * when the checkout still passes another platform's referral, or when
 * plenty of clicks have come in and none has turned into a credited
 * customer. Quiet otherwise (no clicks yet, or too few to tell).
 */
export function handoffCheck(facts: {
  now: Date;
  handoff: HandoffFacts;
}): HandoffCheck | null {
  const { handoff, now } = facts;
  if (handoff.credited > 0) {
    const last = handoff.lastCreditedAt;
    return {
      id: "referral_handoff",
      status: "pass",
      title: "Referred customers are credited",
      detail: `${handoff.credited} customer${handoff.credited === 1 ? "" : "s"} credited from referrals in the last 30 days${last ? `, the last ${since(now, last)}` : ""}.`,
      fix: null,
    };
  }
  if (handoff.oldPlatformKeys.length)
    return {
      id: "referral_handoff",
      status: "warn",
      title: "Your checkout still passes your old platform's referral",
      detail: `Recent Stripe checkouts carry ${keyList(handoff.oldPlatformKeys)}, not Day 1 Partner's. Pass the referral as client_reference_id or metadata.dop_referral, and record sign-ups. Keep the old platform's script until a referred customer is credited here.`,
      fix: "test_purchase",
    };
  if (handoff.clicks < CLICKS_WORTH_WARNING) return null;
  return {
    id: "referral_handoff",
    status: "warn",
    title: "No referred customer credited yet",
    detail: `${handoff.clicks} referral clicks in the last 30 days, but no customer has been credited from one. If any of them bought, your checkout isn't passing the referral to Stripe (client_reference_id or metadata.dop_referral) and sign-ups aren't recorded. Keep any old platform's script until a referred customer is credited here.`,
    fix: "test_purchase",
  };
}
