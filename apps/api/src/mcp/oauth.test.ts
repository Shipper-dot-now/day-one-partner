import { resetDatabase } from "@dop/db/testing";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type {
  OAuthClientInformationMixed,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
  WEB_URL,
} from "../test/harness.ts";
import { asUser, newProgram } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

const MCP_URL = new URL("/v1/mcp", WEB_URL);
const CALLBACK = "http://localhost:6274/oauth/callback";
const fetchApp = async (input: string | URL, init?: RequestInit) =>
  t.app.fetch(new Request(input, init));

/** An agent's OAuth state, as an MCP client such as Claude.ai keeps it. */
class AgentAuth implements OAuthClientProvider {
  client?: OAuthClientInformationMixed;
  saved?: OAuthTokens;
  verifier = "";
  authorizationUrl?: URL;
  get redirectUrl() {
    return CALLBACK;
  }
  get clientMetadata() {
    return {
      client_name: "Test Agent",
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

function transportFor(provider: AgentAuth) {
  return new StreamableHTTPClientTransport(MCP_URL, {
    authProvider: provider,
    fetch: fetchApp,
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
async function approve(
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

async function owner() {
  const cookie = await signUp(t.app, `owner-${crypto.randomUUID()}@x.test`);
  const workspace = async (name: string) => {
    const id = await createWorkspace(
      t.app,
      cookie,
      `ws-${crypto.randomUUID()}`,
    );
    await t.app.request(
      `/v1/workspaces/${id}/programs`,
      asUser(cookie, "POST", newProgram({ name })),
    );
    return id;
  };
  return {
    cookie,
    first: await workspace("First"),
    second: await workspace("Second"),
  };
}

/** Runs the whole sign-in as the official MCP client does it. */
async function connectWithOAuth(o: Awaited<ReturnType<typeof owner>>) {
  const provider = new AgentAuth();
  const first = new Client({ name: "agent", version: "1.0.0" });
  await expect(
    first.connect(transportFor(provider) as Transport),
  ).rejects.toBeInstanceOf(UnauthorizedError);
  const authorizationUrl = provider.authorizationUrl;
  if (!authorizationUrl)
    throw new Error("The client was never sent to sign in");
  const callback = await approve({
    authorizationUrl,
    cookie: o.cookie,
    workspaceId: o.second,
  });
  expect(callback.origin + callback.pathname).toBe(CALLBACK);
  const transport = transportFor(provider);
  await transport.finishAuth(callback.searchParams.get("code") ?? "");
  const client = new Client({ name: "agent", version: "1.0.0" });
  await client.connect(transport as Transport);
  return { client, provider, authorizationUrl };
}

const textOf = (result: Awaited<ReturnType<Client["callTool"]>>) =>
  z.array(z.object({ text: z.string() })).parse(result.content)[0]?.text ?? "";

describe("agents connecting with OAuth", () => {
  it("publishes where and how to sign in", async () => {
    const challenge = await t.app.request(MCP_URL, { method: "POST" });
    expect(challenge.status).toBe(401);
    expect(challenge.headers.get("WWW-Authenticate")).toBe(
      `Bearer resource_metadata="${WEB_URL}/.well-known/oauth-protected-resource/v1/mcp"`,
    );
    const resource = await (
      await t.app.request("/.well-known/oauth-protected-resource/v1/mcp")
    ).json();
    expect(resource).toMatchObject({
      resource: `${WEB_URL}/v1/mcp`,
      authorization_servers: [`${WEB_URL}/api/auth`],
    });
    const server = await t.app.request(
      "/.well-known/oauth-authorization-server/api/auth",
    );
    expect(server.headers.get("access-control-allow-origin")).toBe("*");
    expect(await server.json()).toMatchObject({
      issuer: `${WEB_URL}/api/auth`,
      authorization_endpoint: `${WEB_URL}/api/auth/oauth2/authorize`,
      token_endpoint: `${WEB_URL}/api/auth/oauth2/token`,
      registration_endpoint: `${WEB_URL}/api/auth/oauth2/register`,
      code_challenge_methods_supported: ["S256"],
    });
  });

  it("registers, signs in, and works in the one workspace the person picked", async () => {
    const o = await owner();
    const { client, provider } = await connectWithOAuth(o);
    const status = JSON.parse(
      textOf(await client.callTool({ name: "get_setup_status" })),
    );
    expect(status.workspaceId).toBe(o.second);
    const programs = JSON.parse(
      textOf(await client.callTool({ name: "list_programs" })),
    );
    expect(programs.programs).toEqual([
      expect.objectContaining({ name: "Second" }),
    ]);
    await client.close();

    const token = provider.saved?.access_token ?? "";
    const bearer = { headers: { Authorization: `Bearer ${token}` } };
    const own = await t.app.request(
      `/v1/workspaces/${o.second}/programs`,
      bearer,
    );
    expect(own.status).toBe(200);
    const other = await t.app.request(
      `/v1/workspaces/${o.first}/programs`,
      bearer,
    );
    expect(other.status).toBe(404);
    const keys = await t.app.request(
      `/v1/workspaces/${o.second}/api-keys`,
      bearer,
    );
    expect(keys.status).toBe(403);
  });

  it("refreshes its access with the refresh token", async () => {
    const o = await owner();
    const { provider } = await connectWithOAuth(o);
    const clientId = provider.client?.client_id ?? "";
    const refreshed = await t.app.request("/api/auth/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: provider.saved?.refresh_token ?? "",
        client_id: clientId,
        resource: `${WEB_URL}/v1/mcp`,
      }),
    });
    expect(refreshed.status).toBe(200);
    const { access_token } = z
      .object({ access_token: z.string() })
      .parse(await refreshed.json());
    const res = await t.app.request(`/v1/workspaces/${o.second}/programs`, {
      headers: { Authorization: `Bearer ${access_token}` },
    });
    expect(res.status).toBe(200);
  });

  it("sends the agent away empty-handed when the person denies it", async () => {
    const o = await owner();
    const provider = new AgentAuth();
    await expect(
      new Client({ name: "agent", version: "1.0.0" }).connect(
        transportFor(provider) as Transport,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedError);
    const callback = await approve(
      {
        authorizationUrl: provider.authorizationUrl ?? new URL(WEB_URL),
        cookie: o.cookie,
        workspaceId: o.first,
      },
      false,
    );
    expect(callback.searchParams.get("error")).toBe("access_denied");
    expect(callback.searchParams.has("code")).toBe(false);
  });

  it("refuses tokens it didn't issue", async () => {
    const res = await t.app.request(MCP_URL, {
      method: "POST",
      headers: {
        Authorization: "Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.",
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    expect(res.status).toBe(401);
  });
});
