/**
 * How many reverse proxies of your own sit in front of the dashboard, each
 * adding the address it was reached from to the end of X-Forwarded-For.
 * Anything missing or not a whole number counts as 0.
 */
export function trustedProxyHops(value: string | undefined): number {
  const trimmed = value?.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) return 0;
  return Number.parseInt(trimmed, 10);
}

/**
 * The visitor's IP from X-Forwarded-For, counted from the right.
 *
 * A caller can write anything into the header, and each proxy only adds to
 * its end, so the first entry proves nothing. With `hops` proxies of our
 * own in front, the entry `hops` places from the right was written by the
 * outermost of them: the address that reached it. With no proxy (0 hops)
 * the header is entirely the caller's, so no address is believed: Next.js
 * fills it with the connection's own address only when the caller left it
 * out, so the two can't be told apart.
 */
export function visitorIp(
  forwardedFor: string | null,
  hops: number,
): string | null {
  if (hops < 1 || !forwardedFor) return null;
  const entries = forwardedFor
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (entries.length < hops) return null;
  return entries[entries.length - hops] ?? null;
}
