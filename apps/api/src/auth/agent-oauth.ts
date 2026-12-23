import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import type { ClientMetadataResourceFetch } from "@better-auth/oauth-provider";
import { jwt } from "better-auth/plugins";

/** The access token claim naming the workspace the person picked. */
export const WORKSPACE_CLAIM = "dop_workspace";

/** The MCP server, which agents' access tokens are issued for. */
export const mcpResource = (webUrl: string) => `${webUrl}/v1/mcp`;

/**
 * Lets an AI agent such as Claude.ai or ChatGPT connect with "Connect" rather
 * than an API key: Better Auth becomes an OAuth 2.1 server for the MCP
 * server (`@better-auth/mcp`). The agent registers itself (dynamic client
 * registration), the person signs in, picks one workspace and approves, and
 * the agent gets an hour-long access token for that workspace and a refresh
 * token. auth/oauth-token.ts checks the tokens.
 *
 * The dashboard's pages do the person's part: /sign-in, then
 * /oauth/workspace and /oauth/consent.
 *
 * Newer MCP clients skip registration and name themselves by the address
 * of a metadata document they host (Client ID Metadata Documents, `cimd`).
 * `fetchClientMetadata` reads it: each host passes a transport fit for its
 * network (client-metadata-fetch.ts).
 */
export function agentOAuthPlugins(
  webUrl: string,
  fetchClientMetadata: ClientMetadataResourceFetch,
) {
  return [
    // Signs the access tokens; its keys live in `jwks`, encrypted with the
    // auth secret.
    jwt({ disableSettingJwtHeader: true }),
    mcp({
      resource: mcpResource(webUrl),
      loginPage: "/sign-in",
      consentPage: "/oauth/consent",
      scopes: ["openid", "profile", "email", "offline_access"],
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      clientRegistrationDefaultApplicationType: "infer",
      postLogin: {
        page: "/oauth/workspace",
        // Every new authorization asks which workspace, once; the page then
        // continues with that workspace active.
        shouldRedirect: ({ isContinuation }) => !isContinuation,
        // Consent is per workspace, so approving one never covers another.
        consentReferenceId: ({ session }) =>
          typeof session.activeOrganizationId === "string"
            ? session.activeOrganizationId
            : undefined,
      },
      customAccessTokenClaims: ({ referenceId }) =>
        referenceId ? { [WORKSPACE_CLAIM]: referenceId } : {},
    }),
    // MCP's profile: the document must name the client and its redirects,
    // which the consent page shows. Registration stays open alongside it
    // for clients that don't do CIMD yet.
    cimd({
      fetchClientMetadataResource: fetchClientMetadata,
      metadataProfile: "mcp-2026-07-28",
    }),
  ];
}
