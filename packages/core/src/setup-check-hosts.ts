/** "example.com" for "https://www.example.com/pricing"; null if unparseable. */
export function siteHost(url: string): string | null {
  try {
    return normalizeHost(new URL(url).hostname);
  } catch {
    return null;
  }
}

export function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/^www\./, "");
}

/**
 * Addresses a company's pages load on without being its site: Google
 * Translate's proxy (example-com.translate.goog) and Vercel's previews
 * (app-git-branch-team.vercel.app). The tracking script reports them like
 * any other host, but they aren't where referral links should land.
 */
const BORROWED_HOST = /(^|\.)(translate\.goog|vercel\.app)$/;

/**
 * The hosts worth reporting: each once, without borrowed ones, unless a
 * program's own website lives there.
 */
export function companyHosts(hosts: string[], expected: string[]): string[] {
  const keep = new Set(expected);
  return [
    ...new Set(
      hosts
        .map(normalizeHost)
        .filter((host) => keep.has(host) || !BORROWED_HOST.test(host)),
    ),
  ];
}

/** Each program website once, by host; the first spelling of each is kept. */
export function uniqueWebsites(websites: string[]): string[] {
  const byHost = new Map<string, string>();
  for (const website of websites) {
    const key = siteHost(website) ?? website;
    if (!byHost.has(key)) byHost.set(key, website);
  }
  return [...byHost.values()];
}

/** When each of the company's hosts last loaded the script (borrowed ones skipped). */
export function latestSightings(
  sightings: { host: string; lastSeenAt: Date }[],
  expected: string[],
): Map<string, Date> {
  const kept = new Set(
    companyHosts(
      sightings.map((s) => s.host),
      expected,
    ),
  );
  const seen = new Map<string, Date>();
  for (const { host, lastSeenAt } of sightings) {
    const key = normalizeHost(host);
    const previous = seen.get(key);
    if (kept.has(key) && (!previous || lastSeenAt > previous)) {
      seen.set(key, lastSeenAt);
    }
  }
  return seen;
}

/** Anyone can report a sighting, so never echo an unbounded host list. */
const MAX_LISTED_HOSTS = 3;

export function hostList(hosts: string[]): string {
  const shown = hosts.slice(0, MAX_LISTED_HOSTS).join(", ");
  const more = hosts.length - MAX_LISTED_HOSTS;
  return more > 0 ? `${shown} and ${more} more` : shown;
}
