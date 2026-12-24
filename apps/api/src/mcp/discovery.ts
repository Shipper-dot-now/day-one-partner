import {
  oauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata,
} from "@better-auth/oauth-provider";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { mcpResource } from "../auth/agent-oauth.ts";
import type { Auth } from "../auth/auth.ts";
import type { AppEnv } from "../context.ts";

/** The docs a person can read about connecting an agent, on any install. */
const DOCUMENTATION = "https://dayonepartner.com/docs";

/** Where an agent learns how to sign in to the MCP server (RFC 9728). */
const PROTECTED_RESOURCE = "/.well-known/oauth-protected-resource";

export const resourceMetadataUrl = (webUrl: string) =>
  `${webUrl}${PROTECTED_RESOURCE}/v1/mcp`;

/**
 * The documents an MCP client reads after the server first answers 401:
 * the protected resource's (pointing at Better Auth as its authorization
 * server), then the authorization server's own (RFC 8414, and OpenID's).
 * Better Auth's issuer has a path (/api/auth), so each sits at the root
 * with that path appended, where clients look. Public, and readable from
 * any website.
 */
export function discoveryRoutes({
  auth,
  urls,
}: {
  auth: Auth;
  urls: { web: string };
}) {
  const authServer = oauthProviderAuthServerMetadata(auth);
  const openId = oauthProviderOpenIdConfigMetadata(auth);
  const protectedResource = async () => ({
    resource: mcpResource(urls.web),
    authorization_servers: [(await auth.$context).baseURL],
    bearer_methods_supported: ["header"],
    scopes_supported: ["openid", "profile", "email", "offline_access"],
    resource_name: "Day One Partner",
    resource_documentation: DOCUMENTATION,
  });
  return new Hono<AppEnv>()
    .use("/.well-known/*", cors({ origin: "*", allowMethods: ["GET"] }))
    .get(`${PROTECTED_RESOURCE}/v1/mcp`, async (c) =>
      c.json(await protectedResource()),
    )
    .get(PROTECTED_RESOURCE, async (c) => c.json(await protectedResource()))
    .get("/.well-known/oauth-authorization-server/api/auth", (c) =>
      authServer(c.req.raw),
    )
    .get("/.well-known/openid-configuration/api/auth", (c) =>
      openId(c.req.raw),
    );
}
