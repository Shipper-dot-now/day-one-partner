import { getSessionCookie } from "better-auth/cookies";
import { type NextRequest, NextResponse } from "next/server";
import { embedResponse } from "@/lib/embed-headers";

/**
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
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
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
    "/embed/:path*",
  ],
};
