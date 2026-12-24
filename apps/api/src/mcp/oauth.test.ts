import { resetDatabase } from "@dop/db/testing";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  AgentAuth,
  approve,
  connectWithOAuth,
  MCP_URL,
  refresh,
  transportFor,
} from "../test/agent-oauth.ts";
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
      resource_documentation: "https://dayonepartner.com/docs",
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
    const { client, provider } = await connectWithOAuth(t, {
      cookie: o.cookie,
      workspaceId: o.second,
    });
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
    const { provider } = await connectWithOAuth(t, {
      cookie: o.cookie,
      workspaceId: o.second,
    });
    const refreshed = await refresh(t, provider);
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
        transportFor(t, provider) as Transport,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedError);
    const callback = await approve(
      t,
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
