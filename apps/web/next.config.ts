import type { NextConfig } from "next";

/**
 * Browsers reach the API through this app's own origin, so auth cookies are
 * first-party (Safari blocks cookies set by an API on another domain) and
 * Stripe's OAuth redirect lands with the session attached.
 */
const apiOrigin = process.env.API_INTERNAL_URL ?? "http://localhost:3001";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  rewrites: () =>
    Promise.resolve([
      {
        source: "/api/auth/:path*",
        destination: `${apiOrigin}/api/auth/:path*`,
      },
      { source: "/v1/:path*", destination: `${apiOrigin}/v1/:path*` },
      { source: "/t.js", destination: `${apiOrigin}/t.js` },
    ]),
};

export default nextConfig;
