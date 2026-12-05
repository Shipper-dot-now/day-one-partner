import { getSessionCookie } from "better-auth/cookies";
import { type NextRequest, NextResponse } from "next/server";
import { trustedProxyHops, visitorIp } from "@/lib/client-ip";
import { embedResponse } from "@/lib/embed-headers";

/** Read by the API's client-ip middleware; keep the names in step. */
const CLIENT_IP_HEADER = "x-dop-client-ip";
const PROXY_SECRET_HEADER = "x-dop-proxy-secret";
/**
 * The only API calls that use the visitor's IP: sign-in rate limits and
 * sessions, click tracking, the refer-a-friend embed, and signing in on a
 * company's own domain. On Cloudflare
 * these never reach middleware: cloudflare.js hands them to the API Worker,
 * which reads the IP from Cloudflare.
 */
const NEEDS_IP = ["/api/auth/", "/v1/track/", "/v1/embed/", "/v1/sites/"];

/**
 * Where the API runs on Node (local development, the end-to-end tests),
 * API calls go out through next.config.ts's rewrites. The visitor's address
 * is passed on with a secret the API checks, so nobody can claim an address
 * by calling the API directly. It's read from X-Forwarded-For, counted from
 * the right past the TRUSTED_PROXY_HOPS reverse proxies of your own (see
 * docs/visitor-ips.md); with none, no address is believed.
 */
function toApi(request: NextRequest): NextResponse {
  const headers = new Headers(request.headers);
  headers.delete(CLIENT_IP_HEADER);
  headers.delete(PROXY_SECRET_HEADER);
  const ip = visitorIp(
    request.headers.get("x-forwarded-for"),
    trustedProxyHops(process.env.TRUSTED_PROXY_HOPS),
  );
  const secret = process.env.PROXY_SECRET;
  if (ip && secret) {
    headers.set(CLIENT_IP_HEADER, ip);
    headers.set(PROXY_SECRET_HEADER, secret);
  }
  return NextResponse.next({ request: { headers } });
}

/**
 * Middleware, on the edge runtime: Next.js 16 calls it deprecated in favour
 * of proxy.ts, but proxy.ts runs only on Node.js, which OpenNext can't yet
 * run on Cloudflare Workers.
 *
 * Sends signed-out visitors of dashboard pages to sign-in before any page
 * code loads, so they never see a flash of an empty dashboard.
 *
 * This only checks that a session cookie exists; it can't tell whether the
 * session is still valid. `RequireSession` on each page and the API's own
 * checks remain the real guards. Sign-in pages aren't redirected the other
 * way on the cookie alone, since a stale cookie would then loop.
 *
 * Refer-a-friend pages need no session; they get framing rules instead.
 */
export function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (NEEDS_IP.some((prefix) => pathname.startsWith(prefix))) {
    return toApi(request);
  }
  if (pathname.startsWith("/embed/")) return embedResponse(pathname);
  if (getSessionCookie(request)) return NextResponse.next();
  const signIn = new URL("/sign-in", request.url);
  if (pathname !== "/") signIn.searchParams.set("next", `${pathname}${search}`);
  return NextResponse.redirect(signIn);
}

export const config = {
  matcher: [
    "/",
    "/onboarding",
    "/portal",
    "/workspaces/:path*",
    "/invitations/:path*",
    "/oauth/:path*",
    "/embed/:path*",
    "/api/auth/:path*",
    "/v1/track/:path*",
    "/v1/embed/:path*",
    "/v1/sites/:path*",
  ],
};
