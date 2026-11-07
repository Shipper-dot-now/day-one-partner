// The dashboard Worker's entry: OpenNext's, with the API's paths sent to the
// API Worker. Plain JS because it imports OpenNext's build output, which
// doesn't exist until `pnpm build:cloudflare` has run.
import openNext from "./.open-next/worker.js";

/**
 * Paths the API serves: browsers reach them on the dashboard's own domain,
 * so auth cookies stay first-party, and uptime checks reach its health
 * routes there too. The service binding hands the request over unchanged
 * and returns the API's response as it is, redirects and cookies included.
 * Requests for files in the assets (such as /t.js) never reach this Worker.
 */
const API_PREFIXES = [
  "/api/auth/",
  "/v1/",
  "/health/",
  // OAuth discovery for AI agents (docs/ai-agents.md).
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-authorization-server",
  "/.well-known/openid-configuration",
];

/** @param {string} pathname */
const isApiPath = (pathname) =>
  pathname === "/health" ||
  // The API's public OpenAPI document, which /docs/api renders.
  pathname === "/openapi.json" ||
  API_PREFIXES.some((prefix) => pathname.startsWith(prefix));

/**
 * Staging and previews (env NOINDEX): asks search engines to leave every
 * page out. Files in the assets never reach this Worker.
 * @param {Response} response
 */
function noindex(response) {
  const copy = new Response(response.body, response);
  copy.headers.set("X-Robots-Tag", "noindex, nofollow");
  return copy;
}

export default {
  /**
   * @param {Request} request
   * @param {{ API: { fetch(request: Request): Promise<Response> }, NOINDEX?: string }} env
   * @param {unknown} context
   */
  async fetch(request, env, context) {
    const { pathname } = new URL(request.url);
    const response = isApiPath(pathname)
      ? await env.API.fetch(request)
      : await openNext.fetch(request, env, context);
    return env.NOINDEX ? noindex(response) : response;
  },
};
