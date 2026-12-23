import type { ClientMetadataResourceFetch } from "@better-auth/oauth-provider";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  isNonPublicIpLiteral,
  workersClientMetadataFetch,
} from "../auth/client-metadata-fetch.ts";
import { AgentAuth, connectWithOAuth } from "../test/agent-oauth.ts";
import {
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";

// The address an MCP client names itself by, and the document it hosts there.
const CLIENT_ID = "https://agent.example/oauth/client.json";
const CALLBACK = "http://localhost:6274/oauth/callback";

const fetched: string[] = [];
const serveMetadata: ClientMetadataResourceFetch = (input) => {
  const url = input instanceof Request ? input.url : String(input);
  fetched.push(url);
  if (url !== CLIENT_ID)
    return Promise.resolve(new Response(null, { status: 404 }));
  return Promise.resolve(
    Response.json(
      {
        client_id: CLIENT_ID,
        client_name: "Metadata Agent",
        redirect_uris: [CALLBACK],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      },
      { headers: { "Cache-Control": "max-age=300" } },
    ),
  );
};

/** An MCP client that names itself by URL instead of registering. */
class MetadataAgent extends AgentAuth {
  readonly clientMetadataUrl = CLIENT_ID;
}

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ fetchClientMetadata: serveMetadata });
});
beforeEach(async () => {
  fetched.length = 0;
  await resetDatabase(t.databaseUrl);
});
afterAll(() => t.close());

const textOf = (content: unknown) =>
  z.array(z.object({ text: z.string() })).parse(content)[0]?.text ?? "";

describe("Client ID Metadata Documents", () => {
  it("says so in the authorization server's metadata", async () => {
    const server = await t.app.request(
      "/.well-known/oauth-authorization-server/api/auth",
    );
    expect(await server.json()).toMatchObject({
      client_id_metadata_document_supported: true,
    });
  });

  it("signs in a client named by its metadata URL, without registering", async () => {
    const cookie = await signUp(t.app, `owner-${crypto.randomUUID()}@x.test`);
    const workspaceId = await createWorkspace(
      t.app,
      cookie,
      `ws-${crypto.randomUUID()}`,
    );
    const provider = new MetadataAgent();
    const { client, authorizationUrl } = await connectWithOAuth(t, {
      cookie,
      workspaceId,
      provider,
    });
    expect(authorizationUrl.searchParams.get("client_id")).toBe(CLIENT_ID);
    expect(provider.client?.client_id).toBe(CLIENT_ID);
    expect(fetched).toContain(CLIENT_ID);
    const status = JSON.parse(
      textOf((await client.callTool({ name: "get_setup_status" })).content),
    );
    expect(status.workspaceId).toBe(workspaceId);
    await client.close();
  });

  it("refuses a metadata URL that doesn't serve a valid document", async () => {
    const response = await t.app.request(
      `/api/auth/oauth2/authorize?${new URLSearchParams({
        response_type: "code",
        client_id: "https://agent.example/missing.json",
        redirect_uri: CALLBACK,
        code_challenge: "x".repeat(43),
        code_challenge_method: "S256",
      })}`,
    );
    expect(response.status).toBeGreaterThanOrEqual(300);
    expect(response.headers.get("location") ?? "").not.toContain(CALLBACK);
  });
});

describe("the Workers transport", () => {
  it("refuses plain HTTP, writes and private addresses before fetching", async () => {
    await expect(
      workersClientMetadataFetch("http://agent.example/c.json"),
    ).rejects.toThrow(/HTTPS/);
    await expect(
      workersClientMetadataFetch("https://agent.example/c.json", {
        method: "POST",
      }),
    ).rejects.toThrow(/GET/);
    await expect(
      workersClientMetadataFetch("https://169.254.169.254/latest"),
    ).rejects.toThrow(/public/);
  });

  it("knows special-use IP literals from public ones", () => {
    for (const host of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "[::1]",
      "[fd00::1]",
      "[fe80::1]",
      "[::ffff:10.0.0.1]",
    ]) {
      expect(isNonPublicIpLiteral(host), host).toBe(true);
    }
    for (const host of [
      "8.8.8.8",
      "1.1.1.1",
      "agent.example",
      "[2606:4700::1111]",
    ]) {
      expect(isNonPublicIpLiteral(host), host).toBe(false);
    }
  });
});
