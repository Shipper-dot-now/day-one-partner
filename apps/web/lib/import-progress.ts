/** After this long without moving, an import is taking longer than usual. */
export const SLOW_AFTER_SECONDS = 180;

/** How long ago a running import last moved on, in words. */
export function lastActivity(idleSeconds: number) {
  if (idleSeconds < 10) return "just now";
  if (idleSeconds < 60) return `${idleSeconds} seconds ago`;
  const minutes = Math.floor(idleSeconds / 60);
  return minutes === 1 ? "1 minute ago" : `${minutes} minutes ago`;
}

/** Whole percent done; 100 only once everything is. */
export function percentDone({ done, total }: { done: number; total: number }) {
  if (total <= 0) return 0;
  if (done >= total) return 100;
  return Math.min(99, Math.floor((done / total) * 100));
}

type Reading = { resource: string; page: number | null; left: number };

/** The source's lists, as owners call them. */
const LISTS: Record<string, string> = {
  campaigns: "campaigns",
  programs: "programs",
  groups: "groups",
  flows: "reward flows",
  rewards: "rewards",
  promoters: "affiliates",
  affiliates: "affiliates",
  partners: "affiliates",
  archived_promoters: "archived affiliates",
  referrals: "referrals",
  customers: "referrals",
  commissions: "commissions",
  payouts: "payouts",
  affiliate_coupons: "discount codes",
  links: "affiliates' links",
  link: "affiliates' links",
  payout_methods: "affiliates' payout details",
};

/** What the import is reading now, like "Reading referrals · page 7". */
export function readingLine({ resource, page, left }: Reading) {
  const parts = [`Reading ${LISTS[resource] ?? resource.replaceAll("_", " ")}`];
  // One lookup per affiliate: how many are left says more than a page.
  if (left > 1) parts.push(`${left.toLocaleString("en-US")} left`);
  else if (page && page > 1) parts.push(`page ${page}`);
  return parts.join(" · ");
}
