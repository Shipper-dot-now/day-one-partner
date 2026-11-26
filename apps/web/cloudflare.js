// The dashboard Worker's entry: OpenNext's, with the API's paths sent to the
// API Worker. Plain JS because it imports OpenNext's build output, which
// doesn't exist until `pnpm build:cloudflare` has run.
import openNext from "./.open-next/worker.js";
import { dashboardRedirect, isSiteHost, siteRoute } from "./site-hosts.ts";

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

/**
 * @param {URL} url
 * @param {string} path
 */
const redirectTo = (url, path) =>
  Response.redirect(new URL(`${path}${url.search}`, url).toString(), 302);

/**
 * A request to a company's own domain: only its sign-up pages and the two
 * public reads they make (site-hosts.ts). Null when it should be served
 * as usual.
 * @param {Request} request
 * @param {URL} url
 */
function siteResponse(request, url) {
  const route = siteRoute({
    method: request.method,
    pathname: url.pathname,
    isApi: isApiPath(url.pathname),
  });
  if (route.to === "redirect") return redirectTo(url, route.path);
  if (route.to === "not_found") {
    return Response.json({ error: "not_found" }, { status: 404 });
  }
  return null;
}

export default {
  /**
   * @param {Request} request
   * @param {{ API: { fetch(request: Request): Promise<Response> }, NOINDEX?: string, WEB_URL?: string }} env
   * @param {unknown} context
   */
  async fetch(request, env, context) {
    const url = new URL(request.url);
    const site = isSiteHost(url.hostname, env.WEB_URL);
    const moved = site ? null : dashboardRedirect(url.pathname);
    const early = site
      ? siteResponse(request, url)
      : moved && redirectTo(url, moved);
    if (early) return early;
    const response = isApiPath(url.pathname)
      ? await env.API.fetch(request)
      : await openNext.fetch(request, env, context);
    return env.NOINDEX ? noindex(response) : response;
  },
};
