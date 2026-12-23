import type { ClientMetadataResourceFetch } from "@better-auth/oauth-provider";

/**
 * How the API fetches an MCP client's metadata document (and its `jwks_uri`)
 * when the client names itself by URL (Client ID Metadata Documents,
 * agent-oauth.ts). The address comes from whoever is signing in, so this is
 * an SSRF boundary.
 *
 * On Node (local development and Docker self-hosting) index.ts uses
 * `@better-auth/cimd/node`, which resolves DNS once, refuses any non-public
 * answer and pins the connection to it.
 *
 * On Cloudflare Workers there's no DNS or socket control to pin with, and
 * nothing to protect it from: a Worker's fetch leaves from Cloudflare's
 * network, which can't reach private, loopback or link-local addresses and
 * has no cloud metadata service. What's left for this transport is what the
 * plugin needs on any runtime: HTTPS only, no redirects followed (the
 * plugin treats a redirect as a failed fetch), GET or HEAD only, and no IP
 * literal outside public space even if the plugin's own URL check missed it.
 */
export const workersClientMetadataFetch: ClientMetadataResourceFetch = (
  input,
  init,
) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = (init?.method ?? "GET").toUpperCase();
  if (url.protocol !== "https:") {
    return Promise.reject(new TypeError("Client metadata must use HTTPS"));
  }
  if (method !== "GET" && method !== "HEAD") {
    return Promise.reject(new TypeError("Client metadata is read with GET"));
  }
  if (isNonPublicIpLiteral(url.hostname)) {
    return Promise.reject(new TypeError("Client metadata host isn't public"));
  }
  return fetch(url, { ...init, method, redirect: "manual" });
};

/** An IPv4 or IPv6 literal in loopback, private, link-local or other special-use space. */
export function isNonPublicIpLiteral(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host.includes(":")) return isNonPublicV6(host);
  const parts = host.split(".");
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part))) {
    return false;
  }
  const [a = 0, b = 0] = parts.map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

function isNonPublicV6(host: string): boolean {
  if (host === "::" || host === "::1") return true;
  const mapped = host.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped?.[1]) return isNonPublicIpLiteral(mapped[1]);
  return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(host);
}
