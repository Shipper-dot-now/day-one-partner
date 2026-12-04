import type { NextConfig } from "next";

/**
 * Browsers reach the API through this app's own origin, so auth cookies are
 * first-party (Safari blocks cookies set by an API on another domain) and
 * Stripe's OAuth redirect lands with the session attached.
 *
 * On Cloudflare (DOP_HOST=cloudflare, set by `build:cloudflare`), the
 * dashboard Worker's entry (cloudflare.js) hands those paths to the API
 * Worker itself, so there are no rewrites. Elsewhere (local development,
 * the end-to-end tests) they're rewritten to the API's own address.
 */
/** OAuth discovery documents the API serves for AI agents (docs/ai-agents.md). */
const WELL_KNOWN = [
  "oauth-protected-resource",
  "oauth-authorization-server",
  "openid-configuration",
];

function apiRewrites() {
  if (process.env.DOP_HOST === "cloudflare") return [];
  const api = new URL(process.env.API_INTERNAL_URL ?? "http://localhost:3001")
    .origin;
  return [
    { source: "/api/auth/:path*", destination: `${api}/api/auth/:path*` },
    { source: "/v1/:path*", destination: `${api}/v1/:path*` },
    { source: "/t.js", destination: `${api}/t.js` },
    // The public API reference (/docs/api) reads the API's document here.
    { source: "/openapi.json", destination: `${api}/openapi.json` },
    ...WELL_KNOWN.map((name) => ({
      source: `/.well-known/${name}/:path*`,
      destination: `${api}/.well-known/${name}/:path*`,
    })),
  ];
}

/** Everywhere but the refer-a-friend pages, which set their own framing. */
const notEmbed = "/((?!embed/).*)";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // `next dev` only: 127.0.0.1 stands in for a company's own domain
  // locally and in the end-to-end tests (docs/custom-domains.md).
  allowedDevOrigins: ["127.0.0.1"],
  rewrites: () => Promise.resolve(apiRewrites()),
  // dayonepartner.com links to /login and /signup.
  redirects: () =>
    Promise.resolve([
      { source: "/login", destination: "/sign-in", permanent: false },
      { source: "/signup", destination: "/sign-up", permanent: false },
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
