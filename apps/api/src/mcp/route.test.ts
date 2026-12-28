import { apiKeys } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { eq } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { createTestApp, type TestApp, WEB_URL } from "../test/harness.ts";
import {
  connectAgent,
  MCP_URL,
  workspaceWithKey as makeWorkspace,
  textOf,
} from "../test/mcp.ts";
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

const workspaceWithKey = (role?: "owner" | "member") => makeWorkspace(t, role);
const connect = (key: string) => connectAgent(t, { key, clients });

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

  it("offers the setup, program, money and migration tools", async () => {
    const { key } = await workspaceWithKey();
    const client = await connect(key);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "activate_imported_customer",
      "add_program_file",
      "add_slack_channel",
      "apply_balance_update",
      "assign_promotion_code",
      "cancel_payout",
      "confirm_migration_attribution",
      "confirm_migration_source_stopped",
      "count_announcement_audience",
      "create_payout_batch",
      "create_program",
      "create_promo_post",
      "create_webhook",
      "credit_customer",
      "decide_affiliate",
      "delete_migration_connector",
      "delete_program_file",
      "delete_promo_post",
      "delete_webhook",
      "export_affiliates",
      "export_commissions",
      "export_customers",
      "get_commission",
      "get_commission_totals",
      "get_embed_settings",
      "get_import_history",
      "get_imported_customer",
      "get_migration_connector",
      "get_payout_file",
      "get_program",
      "get_reconciliation",
      "get_report",
      "get_setup_guide",
      "get_setup_status",
      "get_stats",
      "list_affiliates",
      "list_announcements",
      "list_commissions",
      "list_imported_customers",
      "list_migration_connectors",
      "list_opening_balances",
      "list_payable",
      "list_payout_batches",
      "list_program_files",
      "list_programs",
      "list_promo_posts",
      "list_promotion_codes",
      "list_webhook_deliveries",
      "list_webhooks",
      "map_migration_program",
      "mark_payout_batch_paid",
      "mark_payout_returned",
      "preview_balance_update",
      "release_opening_balance",
      "remove_affiliate_rate",
      "remove_promotion_code",
      "rename_program_file",
      "restart_migration_connector",
      "retry_migration_connector",
      "reverse_opening_balance",
      "review_commission",
      "review_imported_customer",
      "rotate_embed_secret",
      "send_announcement",
      "send_test_webhook",
      "set_affiliate_rate",
      "switch_migration_source",
      "update_program",
      "update_promo_post",
      "update_webhook",
    ]);
    expect(client.getInstructions()).toMatch(/minor units/);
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
