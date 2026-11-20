// What a company's own domain (docs/custom-domains.md) may reach on the
// dashboard Worker. Used by cloudflare.js, the Worker's entry.

/** Where a request to a company's own domain goes. */
export type SiteRoute =
  | { to: "page" }
  | { to: "api" }
  | { to: "redirect"; path: string }
  | { to: "not_found" };

/** The only API calls its pages make: the company, and a program's offer. */
const PUBLIC_READS = [/^\/v1\/sites\/[^/]+$/, /^\/v1\/programs\/[^/]+$/];

/** Next.js's own files and the icons, which every page loads. */
const PAGE_FILES = ["/_next/", "/icon.svg", "/apple-icon.png", "/favicon.ico"];

/**
 * Whether the request came in on a company's own domain rather than the
 * dashboard's. False when the dashboard's address isn't known.
 */
export function isSiteHost(hostname: string, webUrl: string | undefined) {
  if (!webUrl) return false;
  return hostname.toLowerCase() !== new URL(webUrl).hostname;
}

/**
 * A company's own domain serves its public sign-up pages and nothing else:
 * no dashboard, no sign-in and no session, so the domain's owner can never
 * be handed anyone's account. Promoters sign up and sign in on the
 * dashboard's address, which those pages link to.
 */
export function siteRoute(request: {
  method: string;
  pathname: string;
  isApi: boolean;
}): SiteRoute {
  const { method, pathname, isApi } = request;
  if (isApi) {
    const read = method === "GET" || method === "HEAD";
    return read && PUBLIC_READS.some((path) => path.test(pathname))
      ? { to: "api" }
      : { to: "not_found" };
  }
  if (pathname === "/apply" || pathname.startsWith("/apply/")) {
    return { to: "page" };
  }
  if (PAGE_FILES.some((file) => pathname.startsWith(file))) {
    return { to: "page" };
  }
  // Links made for the dashboard's address work here too.
  if (pathname.startsWith("/join/")) {
    return {
      to: "redirect",
      path: `/apply/${pathname.slice("/join/".length)}`,
    };
  }
  return { to: "redirect", path: "/apply" };
}

/**
 * On the dashboard's own address the same pages live under /join: where a
 * /apply link should go instead, or null for any other path.
 */
export function dashboardRedirect(pathname: string): string | null {
  if (pathname === "/apply") return "/";
  if (pathname.startsWith("/apply/")) {
    return `/join/${pathname.slice("/apply/".length)}`;
  }
  return null;
}
