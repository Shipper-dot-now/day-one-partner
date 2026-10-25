import type { NextConfig } from "next";

/**
 * Browsers reach the API through this app's own origin, so auth cookies are
 * first-party (Safari blocks cookies set by an API on another domain) and
 * Stripe's OAuth redirect lands with the session attached.
 *
 * Rewrites are fixed when the app is built, so on Vercel the build itself
 * must see API_INTERNAL_URL (https, the API's address) and PROXY_SECRET
 * (shared with the API; see proxy.ts). A build without them would send
 * every API call to localhost, or leave sign-in rate limits unable to tell
 * visitors apart, so it fails instead.
 */
function apiOrigin(): string {
  const value = process.env.API_INTERNAL_URL;
  if (!process.env.VERCEL) return value ?? "http://localhost:3001";
  if (!value?.startsWith("https://")) {
    throw new Error("Set API_INTERNAL_URL to the API's https:// address");
  }
  if (!process.env.PROXY_SECRET) {
    throw new Error("Set PROXY_SECRET (the same value as the API's)");
  }
  return new URL(value).origin;
}

const api = apiOrigin();

/** Everywhere but the refer-a-friend pages, which set their own framing. */
const notEmbed = "/((?!embed/).*)";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  rewrites: () =>
    Promise.resolve([
      { source: "/api/auth/:path*", destination: `${api}/api/auth/:path*` },
      { source: "/v1/:path*", destination: `${api}/v1/:path*` },
      { source: "/t.js", destination: `${api}/t.js` },
    ]),
  headers: () =>
    Promise.resolve([
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains",
          },
        ],
      },
      {
        // The dashboard is never framed: no clickjacking of money actions.
        source: notEmbed,
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
    ]),
};

export default nextConfig;
