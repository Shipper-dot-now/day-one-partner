import { timingSafeEqual } from "node:crypto";
import { countryCode, normalizeIp } from "@dop/core";
import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../context.ts";

/** Set by the dashboard's proxy (on Node): the visitor's IP. */
export const CLIENT_IP_HEADER = "x-dop-client-ip";
/** Set by the dashboard's proxy, proving the IP above came from it. */
export const PROXY_SECRET_HEADER = "x-dop-proxy-secret";
/** Set by Cloudflare on every request it passes on, replacing any sent. */
export const CLOUDFLARE_IP_HEADER = "cf-connecting-ip";

function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The visitor's IP where the API runs on Node, trusted only when the
 * request came through our dashboard, which passes on the address it was
 * given. Anyone calling the API's own address directly could write any
 * address into a header, so without the proxy's secret there is no IP.
 */
export function trustedClientIp(
  headers: Headers,
  proxySecret: string | null,
): string | null {
  if (!proxySecret) return null;
  const given = headers.get(PROXY_SECRET_HEADER);
  if (!given || !sameSecret(given, proxySecret)) return null;
  const ip = headers.get(CLIENT_IP_HEADER);
  return ip ? normalizeIp(ip) : null;
}

/**
 * The visitor's IP on Cloudflare, where browsers reach the API directly
 * (Workers routes on the dashboard's domain) and Cloudflare itself writes
 * this header, so a caller can't choose it.
 */
export function cloudflareClientIp(headers: Headers): string | null {
  const ip = headers.get(CLOUDFLARE_IP_HEADER);
  return ip ? normalizeIp(ip) : null;
}

/**
 * The country of the visitor's IP, as Cloudflare worked it out. It comes
 * from `request.cf`, which Cloudflare attaches outside the HTTP request and
 * the dashboard Worker's service binding hands on, never from a header:
 * those a caller could write. Null off Cloudflare and when it's unknown.
 */
export function visitorCountry(request: Request): string | null {
  const { cf } = request as Request & { cf?: { country?: unknown } };
  return countryCode(cf?.country);
}

/**
 * The request Better Auth sees: the proxy's headers removed, and the
 * trusted IP alone in the one header it reads (see auth.ts). Its rate
 * limits and sessions' IPs then follow real visitors.
 */
export function withTrustedIp(request: Request, ip: string | null): Request {
  const headers = new Headers(request.headers);
  headers.delete(PROXY_SECRET_HEADER);
  headers.delete(CLIENT_IP_HEADER);
  if (ip) headers.set(CLIENT_IP_HEADER, ip);
  return new Request(request, { headers });
}

/**
 * Makes the trusted visitor IP (or null) available as `clientIp`: from
 * Cloudflare when the API runs there, else from the dashboard's proxy.
 * Also its country (`visitorCountry`), before anything rewraps the request.
 */
export const clientIp = (proxySecret: string | null, onCloudflare: boolean) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const headers = c.req.raw.headers;
    c.set(
      "clientIp",
      onCloudflare
        ? cloudflareClientIp(headers)
        : trustedClientIp(headers, proxySecret),
    );
    c.set("visitorCountry", visitorCountry(c.req.raw));
    await next();
  });
