import { apiKeys, member } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { and, eq } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { z } from "zod";
import {
  addMember,
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
  WEB_URL,
} from "../test/harness.ts";
import { asUser, newProgram, parsed } from "../test/programs.ts";
import { setupGuide } from "./setup-guide.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

const clients: Client[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
});

const MCP_URL = new URL("/v1/mcp", WEB_URL);

async function workspaceWithKey(role: "owner" | "member" = "owner") {
  const cookie = await signUp(t.app, `owner-${crypto.randomUUID()}@x.test`);
  const workspaceId = await createWorkspace(
    t.app,
    cookie,
    `ws-${crypto.randomUUID()}`,
  );
  await t.app.request(
    `/v1/workspaces/${workspaceId}/programs`,
    asUser(cookie, "POST", newProgram({ name: "Acme Partners" })),
  );
  const keyOwner =
    role === "owner"
      ? cookie
      : await addMember(t, {
          workspaceId,
          email: `member-${crypto.randomUUID()}@x.test`,
          role: "admin",
        });
  const { key } = await parsed(
    t.app.request(
      `/v1/workspaces/${workspaceId}/api-keys`,
      asUser(keyOwner, "POST", { name: "Agent" }),
    ),
    z.object({ key: z.string() }),
  );
  if (role === "member") {
    // Demoted after making the key: the key follows the role it has now.
    await t.deps.db
      .update(member)
      .set({ role: "member" })
      .where(
        and(eq(member.organizationId, workspaceId), eq(member.role, "admin")),
      );
  }
  return { workspaceId, key };
}

/** An MCP client as Claude Code or Cursor runs it, over real HTTP. */
async function connect(key: string) {
  const transport = new StreamableHTTPClientTransport(MCP_URL, {
    requestInit: { headers: { Authorization: `Bearer ${key}` } },
    fetch: async (input, init) => t.app.fetch(new Request(input, init)),
  });
  const client = new Client({ name: "test-agent", version: "1.0.0" });
  // Its `sessionId` getter may be undefined, which the SDK's own Transport
  // type doesn't allow under exactOptionalPropertyTypes.
  await client.connect(transport as Transport);
  clients.push(client);
  return client;
}

const textOf = (result: Awaited<ReturnType<Client["callTool"]>>) =>
  z.array(z.object({ text: z.string() })).parse(result.content)[0]?.text ?? "";

describe("MCP server", () => {
  it("refuses requests without a valid key, saying how to sign in", async () => {
    for (const headers of [{}, { Authorization: "Bearer dop_api_nope" }]) {
      const res = await t.app.request(MCP_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
      });
      expect(res.status).toBe(401);
      expect(res.headers.get("WWW-Authenticate")).toMatch(/^Bearer /);
    }
    const get = await t.app.request(MCP_URL);
    expect(get.status).toBe(405);
    expect(get.headers.get("Allow")).toBe("POST");
  });

  it("offers the setup and migration tools", async () => {
    const { key } = await workspaceWithKey();
    const client = await connect(key);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "confirm_migration_attribution",
      "confirm_migration_source_stopped",
      "delete_migration_connector",
      "get_migration_connector",
      "get_setup_guide",
      "get_setup_status",
      "list_imported_customers",
      "list_migration_connectors",
      "list_programs",
      "map_migration_program",
      "restart_migration_connector",
      "retry_migration_connector",
      "switch_migration_source",
    ]);
    const guide = await client.readResource({
      uri: "day-one-partner://setup/guide",
    });
    expect(guide.contents[0]).toMatchObject({ text: setupGuide });
    expect(textOf(await client.callTool({ name: "get_setup_guide" }))).toBe(
      setupGuide,
    );
  });

  it("reads the key's own workspace through the API", async () => {
    const { workspaceId, key } = await workspaceWithKey();
    const client = await connect(key);

    const status = JSON.parse(
      textOf(await client.callTool({ name: "get_setup_status" })),
    );
    expect(status).toMatchObject({
      workspaceId,
      tracker: { src: `${WEB_URL}/t.js`, dataKey: workspaceId },
      stripe: { connection: null },
      pages: {
        importFromAnotherPlatform: `${WEB_URL}/workspaces/${workspaceId}/migrations`,
      },
    });
    const programs = JSON.parse(
      textOf(await client.callTool({ name: "list_programs" })),
    );
    expect(programs.programs).toEqual([
      expect.objectContaining({ name: "Acme Partners" }),
    ]);
    expect(
      JSON.parse(
        textOf(await client.callTool({ name: "list_migration_connectors" })),
      ),
    ).toMatchObject({ connectors: [] });
    const customers = await client.callTool({
      name: "list_imported_customers",
      arguments: { cursor: crypto.randomUUID() },
    });
    expect(customers.isError).not.toBe(true);
    expect(JSON.parse(textOf(customers))).toMatchObject({ customers: [] });
    expect(JSON.stringify([status, programs, customers])).not.toContain(key);
  });

  it("passes the API's refusals on to the agent, with its reasons", async () => {
    const owner = await workspaceWithKey();
    const missing = await (await connect(owner.key)).callTool({
      name: "get_migration_connector",
      arguments: { connectorId: crypto.randomUUID() },
    });
    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toMatch(
      /^Day One Partner API returned 404 \(migration_not_found\)\. \S/,
    );

    const demoted = await workspaceWithKey("member");
    const forbidden = await (await connect(demoted.key)).callTool({
      name: "list_migration_connectors",
    });
    expect(forbidden.isError).toBe(true);
    expect(textOf(forbidden)).toBe(
      "Day One Partner API returned 403 (forbidden).",
    );
  });

  it("stops working the moment its key is revoked", async () => {
    const { workspaceId, key } = await workspaceWithKey();
    const client = await connect(key);
    await t.deps.db.delete(apiKeys).where(eq(apiKeys.workspaceId, workspaceId));
    await expect(client.listTools()).rejects.toThrow();
  });
});
