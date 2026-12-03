// What a company's own domain (docs/custom-domains.md) may reach on the
// dashboard Worker. Used by cloudflare.js, the Worker's entry.

/** Where a request to a company's own domain goes. */
export type SiteRoute =
  | { to: "page" }
  | { to: "api" }
  | { to: "redirect"; path: string }
  | { to: "not_found" };

/**
 * The only API calls its pages make: the company, a program's offer and
 * the logo; and the affiliate portal on the domain, signed in with a code
 * to a pass limited to this one company (never a Day One Partner session).
 */
const API_CALLS: { method: string; path: RegExp }[] = [
  { method: "GET", path: /^\/v1\/sites\/[^/]+$/ },
  { method: "GET", path: /^\/v1\/programs\/[^/]+$/ },
  { method: "GET", path: /^\/v1\/brands\/[^/]+\/logo$/ },
  { method: "POST", path: /^\/v1\/sites\/[^/]+\/(code|session)$/ },
  { method: "GET", path: /^\/v1\/sites\/[^/]+\/portal$/ },
  {
    method: "GET",
    path: /^\/v1\/sites\/[^/]+\/affiliates\/[^/]+\/stats$/,
  },
];

/** The domain's pages: sign-up pages, and the affiliate portal. */
const PAGES = ["/apply", "/dashboard"];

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
 * A company's own domain serves its sign-up pages and its affiliates'
 * portal, and nothing else: no dashboard, no Day One Partner sign-in and
 * no session, so the domain's owner can never be handed anyone's account.
 * Affiliates sign in there with an emailed code, to a read-only pass for
 * that company alone.
 */
export function siteRoute(request: {
  method: string;
  pathname: string;
  isApi: boolean;
}): SiteRoute {
  const { method, pathname, isApi } = request;
  if (isApi) {
    const verb = method === "HEAD" ? "GET" : method;
    return API_CALLS.some(
      (call) => call.method === verb && call.path.test(pathname),
    )
      ? { to: "api" }
      : { to: "not_found" };
  }
  if (
    PAGES.some((page) => pathname === page || pathname.startsWith(`${page}/`))
  ) {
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
 * On the dashboard's own address the same pages live under /join, and the
 * portal at /portal: where a link made for a company's domain should go
 * instead, or null for any other path.
 */
export function dashboardRedirect(pathname: string): string | null {
  if (pathname === "/dashboard") return "/portal";
  if (pathname === "/apply") return "/";
  if (pathname.startsWith("/apply/")) {
    return `/join/${pathname.slice("/apply/".length)}`;
  }
  return null;
}
