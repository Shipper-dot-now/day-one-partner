import { timingSafeEqual } from "node:crypto";
import { normalizeIp } from "@dop/core";
import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../context.ts";

/** Set by the dashboard's proxy: the visitor's IP as Vercel saw it. */
export const CLIENT_IP_HEADER = "x-dop-client-ip";
/** Set by the dashboard's proxy, proving the IP above came from it. */
export const PROXY_SECRET_HEADER = "x-dop-proxy-secret";

function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The visitor's IP, trusted only when the request came through our
 * dashboard: browsers reach the API through it, and Vercel sets the
 * address it passes on. Anyone calling the API's own domain directly could
 * write any address into a header, so without the proxy's secret there is
 * no IP at all.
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

/** Makes the trusted visitor IP (or null) available as `clientIp`. */
export const clientIp = (proxySecret: string | null) =>
  createMiddleware<AppEnv>(async (c, next) => {
    c.set("clientIp", trustedClientIp(c.req.raw.headers, proxySecret));
    await next();
  });
