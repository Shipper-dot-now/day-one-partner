import { createApiClient } from "@dop/api-client";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { NextResponse } from "next/server";

/** The API Worker's service binding, on Cloudflare only. */
function apiBinding() {
  try {
    return getCloudflareContext().env.API;
  } catch {
    // Not on Cloudflare: there's no context to read.
    return undefined;
  }
}

/**
 * Server-side calls to the API: through the service binding on Cloudflare,
 * else straight to its address, like next.config.ts's rewrites.
 */
function apiClient() {
  const binding = apiBinding();
  return binding
    ? createApiClient({
        baseUrl: "https://api.internal",
        fetch: (request) => binding.fetch(request),
      })
    : createApiClient({
        baseUrl: process.env.API_INTERNAL_URL ?? "http://localhost:3001",
      });
}

/** Websites change rarely; don't ask the API on every page load. */
const CACHE_MS = 60_000;
/** Programs remembered at once: random slugs can't grow it without bound. */
const CACHE_MAX = 1_000;
const cache = new Map<string, { origins: string[]; until: number }>();

function remember(slug: string, origins: string[]) {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(slug, { origins, until: Date.now() + CACHE_MS });
}

/** The program slug in /embed/<slug>/…; empty if the path is malformed. */
function slugOf(pathname: string): string {
  try {
    return decodeURIComponent(pathname.split("/")[2] ?? "");
  } catch {
    return "";
  }
}

/**
 * Where the company's site and app live: the website's domain without
 * "www.", and any subdomain of it (app.acme.com is often the app). Empty
 * if the address isn't a URL.
 */
function siteOrigins(websiteUrl: string): string[] {
  try {
    const url = new URL(websiteUrl);
    const host = url.hostname.replace(/^www\./, "");
    const port = url.port ? `:${url.port}` : "";
    return [
      `${url.protocol}//${host}${port}`,
      `${url.protocol}//*.${host}${port}`,
    ];
  } catch {
    return [];
  }
}

/** The origins allowed to frame a program's page; empty if there's none. */
async function framingOrigins(slug: string): Promise<string[]> {
  const cached = cache.get(slug);
  if (cached && cached.until > Date.now()) return cached.origins;
  try {
    const { data } = await apiClient().GET("/v1/programs/{slug}", {
      params: { path: { slug } },
    });
    const origins = data ? siteOrigins(data.websiteUrl) : [];
    remember(slug, origins);
    return origins;
  } catch {
    // API unreachable: refuse framing now, but don't remember the failure.
    return [];
  }
}

/**
 * The refer-a-friend page may only be framed by the company's own site, so
 * nobody else can dress it up. It never sends a Referer, since its first
 * address carries the customer's token.
 */
export async function embedResponse(pathname: string): Promise<NextResponse> {
  const slug = slugOf(pathname);
  const ancestors = slug ? await framingOrigins(slug) : [];
  const response = NextResponse.next();
  response.headers.set(
    "Content-Security-Policy",
    `frame-ancestors ${ancestors.length > 0 ? ancestors.join(" ") : "'none'"}`,
  );
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
