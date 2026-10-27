import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type McpConfig, McpEnv } from "./env.ts";
import { createSetupServer } from "./server.ts";

const config: McpConfig = {
  DOP_API_URL: "https://api.example.test",
  DOP_WEB_URL: "https://dashboard.example.test",
  DOP_WORKSPACE_ID: "workspace-one",
};
const clients: Client[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
});

async function connect(options: McpConfig, request: typeof fetch = fetch) {
  const server = createSetupServer(options, request);
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  clients.push(client);
  return client;
}

describe("setup MCP", () => {
  it("offers guide access without exposing authenticated tools", async () => {
    const client = await connect(config);
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual([
      "get_setup_guide",
    ]);
    expect((await client.listResources()).resources[0]?.uri).toBe(
      "day-one-partner://setup/guide",
    );
    const result = await client.callTool({ name: "get_setup_guide" });
    expect(result.isError).not.toBe(true);
    expect(result.content).toEqual([
      {
        type: "text",
        text: await readFile(
          new URL(
            "../../../skills/day-one-partner-setup/SKILL.md",
            import.meta.url,
          ),
          "utf8",
        ),
      },
    ]);
  });

  it("limits requests to configured workspace and keeps session out of results", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ programs: [] })));
    const client = await connect(
      { ...config, DOP_SESSION_COOKIE: "session=secret" },
      request,
    );
    const result = await client.callTool({
      name: "list_programs",
      arguments: {},
    });
    const input = request.mock.calls[0]?.[0];
    expect(input).toBeInstanceOf(Request);
    if (!(input instanceof Request)) throw new Error("Expected a Request");
    expect(input.url).toBe(
      "https://api.example.test/v1/workspaces/workspace-one/programs",
    );
    expect(input.headers.get("cookie")).toBe("session=secret");
    expect(input.redirect).toBe("error");
    expect(JSON.stringify(result)).not.toContain("secret");
    expect(result.isError).not.toBe(true);
  });

  it("reads customer review issues with a scoped cursor and never activates commissions", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        customers: [],
        nextCursor: null,
        counts: { total: 0 },
      }),
    );
    const client = await connect(
      { ...config, DOP_SESSION_COOKIE: "session=secret" },
      request,
    );
    const cursor = "00000000-0000-4000-8000-000000000001";
    const result = await client.callTool({
      name: "list_imported_customers",
      arguments: { cursor },
    });
    const input = request.mock.calls[0]?.[0];
    if (!(input instanceof Request)) throw new Error("Expected a Request");
    expect(input.method).toBe("GET");
    expect(input.url).toBe(
      `https://api.example.test/v1/workspaces/workspace-one/migrations/customers?cursor=${cursor}`,
    );
    expect(result.isError).not.toBe(true);
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  it("returns setup configuration with Stripe connection", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(
          JSON.stringify({ connection: null, keySetup: { livemode: false } }),
        ),
      );
    const client = await connect(
      { ...config, DOP_SESSION_COOKIE: "session=secret" },
      request,
    );
    const result = await client.callTool({ name: "get_setup_status" });
    expect(JSON.stringify(result)).toContain(
      "https://dashboard.example.test/t.js",
    );
    expect(JSON.stringify(result)).toContain("workspace-one");
  });

  it("redacts network errors and rejects expired sessions", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("session=secret"))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "secret body" }), { status: 401 }),
      );
    const client = await connect(
      { ...config, DOP_SESSION_COOKIE: "session=secret" },
      request,
    );
    const network = await client.callTool({ name: "list_programs" });
    const expired = await client.callTool({ name: "list_programs" });
    expect(network.isError).toBe(true);
    expect(expired.isError).toBe(true);
    expect(JSON.stringify(network)).not.toContain("secret");
    expect(JSON.stringify(expired)).not.toContain("secret");
    expect(JSON.stringify(expired)).toContain("401");
  });
});

describe("MCP configuration", () => {
  it.each([
    "http://remote.example",
    "https://user:pass@example.com",
    "https://example.com/path",
    "https://example.com?token=secret",
  ])("rejects unsafe API origin %s", (url) => {
    expect(McpEnv.safeParse({ ...config, DOP_API_URL: url }).success).toBe(
      false,
    );
  });
  it("accepts loopback development and rejects cookie header injection", () => {
    expect(
      McpEnv.parse({ ...config, DOP_API_URL: "http://localhost:3001" })
        .DOP_API_URL,
    ).toBe("http://localhost:3001");
    expect(
      McpEnv.safeParse({ ...config, DOP_SESSION_COOKIE: "x\r\ninjected: yes" })
        .success,
    ).toBe(false);
  });
});

it("serves guide over the real stdio entrypoint from another directory", async () => {
  const client = new Client({ name: "stdio-test", version: "1.0.0" });
  clients.push(client);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("./index.ts", import.meta.url))],
    env: {
      DOP_API_URL: config.DOP_API_URL,
      DOP_WEB_URL: config.DOP_WEB_URL,
      DOP_WORKSPACE_ID: config.DOP_WORKSPACE_ID,
    },
    cwd: "/tmp",
    stderr: "pipe",
  });
  await client.connect(transport);
  const resource = await client.readResource({
    uri: "day-one-partner://setup/guide",
  });
  expect(JSON.stringify(resource.contents)).toContain("Stripe");
  expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual([
    "get_setup_guide",
  ]);
});
