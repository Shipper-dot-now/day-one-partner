import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type {
  OAuthClientInformationMixed,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { expect } from "vitest";
import { z } from "zod";
import { type TestApp, WEB_URL } from "./harness.ts";
import { asUser } from "./programs.ts";

export const MCP_URL = new URL("/v1/mcp", WEB_URL);
const CALLBACK = "http://localhost:6274/oauth/callback";

/** An agent's OAuth state, as an MCP client such as Claude.ai keeps it. */
export class AgentAuth implements OAuthClientProvider {
  client?: OAuthClientInformationMixed;
  saved?: OAuthTokens | undefined;
  verifier = "";
  authorizationUrl?: URL;
  readonly name: string;
  constructor(name = "Test Agent") {
    this.name = name;
  }
  get redirectUrl() {
    return CALLBACK;
  }
  get clientMetadata() {
    return {
      client_name: this.name,
      redirect_uris: [CALLBACK],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }
  clientInformation() {
    return this.client;
  }
  saveClientInformation(info: OAuthClientInformationMixed) {
    this.client = info;
  }
  tokens() {
    return this.saved;
  }
  saveTokens(tokens: OAuthTokens) {
    this.saved = tokens;
  }
  redirectToAuthorization(url: URL) {
    this.authorizationUrl = url;
  }
  saveCodeVerifier(verifier: string) {
    this.verifier = verifier;
  }
  codeVerifier() {
    return this.verifier;
  }
}

export function transportFor(t: TestApp, provider: AgentAuth) {
  return new StreamableHTTPClientTransport(MCP_URL, {
    authProvider: provider,
    fetch: async (input: string | URL, init?: RequestInit) =>
      t.app.fetch(new Request(input, init)),
  });
}

/** The query Better Auth signed, as the dashboard's pages send it back. */
function signedQuery(search: string) {
  const params = new URLSearchParams(search);
  const signed = new Set(params.getAll("ba_param"));
  const kept = new URLSearchParams();
  for (const [key, value] of params) {
    if (key === "sig" || key === "ba_param" || signed.has(key)) {
      kept.append(key, value);
    }
  }
  return kept.toString();
}

const Redirect = z.object({ url: z.string() });

/** What the person does in the dashboard: pick the workspace and answer. */
export async function approve(
  t: TestApp,
  input: { authorizationUrl: URL; cookie: string; workspaceId: string },
  accept = true,
): Promise<URL> {
  const opened = await t.app.request(input.authorizationUrl, {
    headers: { Cookie: input.cookie },
  });
  expect(opened.status).toBe(302);
  const picker = new URL(opened.headers.get("location") ?? "", WEB_URL);
  expect(picker.pathname).toBe("/oauth/workspace");

  await t.app.request(
    "/api/auth/organization/set-active",
    asUser(input.cookie, "POST", { organizationId: input.workspaceId }),
  );
  const consent = new URL(
    Redirect.parse(
      await (
        await t.app.request(
          "/api/auth/oauth2/continue",
          asUser(input.cookie, "POST", {
            postLogin: true,
            oauth_query: signedQuery(picker.search),
          }),
        )
      ).json(),
    ).url,
    WEB_URL,
  );
  expect(consent.pathname).toBe("/oauth/consent");
  const answered = await t.app.request(
    "/api/auth/oauth2/consent",
    asUser(input.cookie, "POST", {
      accept,
      oauth_query: signedQuery(consent.search),
    }),
  );
  return new URL(Redirect.parse(await answered.json()).url);
}

/**
 * Runs the whole sign-in as the official MCP client does it; with
 * `provider`, as that already registered agent signing in again.
 */
export async function connectWithOAuth(
  t: TestApp,
  input: {
    cookie: string;
    workspaceId: string;
    name?: string;
    provider?: AgentAuth;
  },
) {
  const provider = input.provider ?? new AgentAuth(input.name);
  provider.saved = undefined;
  const first = new Client({ name: "agent", version: "1.0.0" });
  await expect(
    first.connect(transportFor(t, provider) as Transport),
  ).rejects.toBeInstanceOf(UnauthorizedError);
  const authorizationUrl = provider.authorizationUrl;
  if (!authorizationUrl)
    throw new Error("The client was never sent to sign in");
  const callback = await approve(t, {
    authorizationUrl,
    cookie: input.cookie,
    workspaceId: input.workspaceId,
  });
  expect(callback.origin + callback.pathname).toBe(CALLBACK);
  const transport = transportFor(t, provider);
  await transport.finishAuth(callback.searchParams.get("code") ?? "");
  const client = new Client({ name: "agent", version: "1.0.0" });
  await client.connect(transport as Transport);
  return { client, provider, authorizationUrl };
}

/** Swaps the agent's refresh token for new tokens, as it does each hour. */
export function refresh(t: TestApp, provider: AgentAuth) {
  return t.app.request("/api/auth/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: provider.saved?.refresh_token ?? "",
      client_id: provider.client?.client_id ?? "",
      resource: MCP_URL.href,
    }),
  });
}
