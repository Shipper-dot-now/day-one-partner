/**
 * The ad networks' own click IDs: each is added to the landing page's
 * address only when someone clicks one of that network's paid ads. (Meta's
 * fbclid is left out: Facebook adds it to ordinary, unpaid links too.)
 */
const CLICK_IDS: Record<string, string> = {
  gclid: "Google Ads",
  gbraid: "Google Ads",
  wbraid: "Google Ads",
  dclid: "Google Ads",
  msclkid: "Microsoft Ads",
  ttclid: "TikTok Ads",
  li_fat_id: "LinkedIn Ads",
  twclid: "X Ads",
  sccid: "Snapchat Ads",
};

/** utm_medium values that mean a paid campaign. */
const PAID_MEDIUMS = new Set([
  "cpc",
  "ppc",
  "cpm",
  "paid",
  "paidsearch",
  "paid_search",
  "paid-search",
  "paidsocial",
  "paid_social",
  "paid-social",
  "sem",
  "display",
]);

/** Google's ad-serving hosts, when the visit came straight from an ad. */
const AD_REFERRERS = [
  "googleadservices.com",
  "doubleclick.net",
  "googlesyndication.com",
];

const hostOf = (url: string | null) => {
  const parsed = url ? URL.parse(url) : null;
  return parsed?.hostname.toLowerCase() ?? null;
};

/**
 * The paid ad an affiliate's link was clicked from, from the landing
 * page's address and its referrer, e.g. "Google Ads"; null when nothing
 * says it was an ad. A paid ad isn't proof of bidding on the company's
 * brand, but it's how that's spotted, so it's worth a look.
 */
export function paidAdSource(click: {
  landingUrl: string | null;
  referrer: string | null;
}): string | null {
  const landing = click.landingUrl ? URL.parse(click.landingUrl) : null;
  if (landing) {
    for (const [name, value] of landing.searchParams) {
      const network = CLICK_IDS[name.toLowerCase()];
      if (network && value) return network;
    }
    const medium = landing.searchParams.get("utm_medium")?.toLowerCase();
    if (medium && PAID_MEDIUMS.has(medium))
      return `a paid campaign (utm_medium=${medium})`;
  }
  const referrer = hostOf(click.referrer);
  if (
    referrer &&
    AD_REFERRERS.some((ad) => referrer === ad || referrer.endsWith(`.${ad}`))
  )
    return "Google Ads";
  return null;
}
