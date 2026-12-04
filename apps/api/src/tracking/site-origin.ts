/** A program website's host, without a leading "www.". */
function siteOf(websiteUrl: string): string | null {
  try {
    const host = new URL(websiteUrl).hostname.toLowerCase();
    return host.replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

/**
 * Whether a page on `host` belongs to one of the company's websites: the
 * site itself, or any subdomain of it (www.example.com covers
 * example.com, app.example.com and www.example.com).
 */
export function onCompanySite(host: string, websiteUrls: string[]): boolean {
  return websiteUrls.some((url) => {
    const site = siteOf(url);
    return site !== null && (host === site || host.endsWith(`.${site}`));
  });
}
