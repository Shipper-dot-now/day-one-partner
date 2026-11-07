import { affiliates, referrals } from "@dop/db";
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
import { z } from "zod";
import { createTestApp, signUp, type TestApp } from "../test/harness.ts";
import {
  callJson,
  connectAgent,
  textOf,
  workspaceWithKey,
} from "../test/mcp.ts";
import { asUser } from "../test/programs.ts";
import { firstRecords, MCP_EXPORT_ROWS } from "./export-tools.ts";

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

/** A workspace with one approved affiliate, and an agent on its key. */
async function company() {
  const owner = await workspaceWithKey(t);
  const ada = await signUp(t.app, `ada-${crypto.randomUUID()}@x.test`, "Ada");
  await t.app.request(
    `/v1/programs/${owner.slug}/applications`,
    asUser(ada, "POST", {}),
  );
  const [affiliate] = await t.deps.db
    .select()
    .from(affiliates)
    .where(eq(affiliates.workspaceId, owner.workspaceId));
  if (!affiliate) throw new Error("no affiliate");
  const client = await connectAgent(t, { key: owner.key, clients });
  return { ...owner, client, affiliate, programId: affiliate.programId };
}

const hintsOf = async (client: Client) =>
  Object.fromEntries(
    (await client.listTools()).tools.map((tool) => [
      tool.name,
      [tool.annotations?.readOnlyHint, tool.annotations?.destructiveHint],
    ]),
  );

const failureOf = async (
  client: Client,
  name: string,
  args: Record<string, unknown>,
) => {
  const result = await client.callTool({ name, arguments: args });
  expect(result.isError, name).toBe(true);
  return textOf(result);
};

describe("day-to-day MCP tools", () => {
  it("marks reads read-only, and releases, reversals and activation destructive", async () => {
    const hints = await hintsOf((await company()).client);
    for (const name of [
      "list_promotion_codes",
      "list_promo_posts",
      "get_embed_settings",
      "get_reconciliation",
      "get_import_history",
      "get_imported_customer",
      "export_affiliates",
      "export_commissions",
      "export_customers",
    ])
      expect(hints[name], name).toEqual([true, false]);
    for (const name of [
      "assign_promotion_code",
      "create_promo_post",
      "update_promo_post",
      "review_imported_customer",
    ])
      expect(hints[name], name).toEqual([false, false]);
    for (const name of [
      "remove_promotion_code",
      "delete_promo_post",
      "rotate_embed_secret",
      "activate_imported_customer",
      "release_opening_balance",
      "reverse_opening_balance",
    ])
      expect(hints[name], name).toEqual([false, true]);
  });

  it("writes, rewrites and removes promo posts, and lists promotion codes", async () => {
    const { client, programId, affiliate } = await company();
    const post = z.object({ id: z.uuid() }).parse(
      await callJson(client, "create_promo_post", {
        programId,
        title: "Try Acme",
        body: "Acme saves hours: {link}",
      }),
    );
    await callJson(client, "update_promo_post", {
      programId,
      postId: post.id,
      title: "Try Acme today",
      body: "Acme saves hours: {link}",
    });
    expect(await callJson(client, "list_promo_posts", { programId })).toEqual({
      posts: [
        expect.objectContaining({ id: post.id, title: "Try Acme today" }),
      ],
    });
    expect(
      await callJson(client, "delete_promo_post", {
        programId,
        postId: post.id,
      }),
    ).toEqual({ postId: post.id, removed: true });
    expect(
      await callJson(client, "list_promotion_codes", {
        affiliateId: affiliate.id,
      }),
    ).toEqual({ assignments: [] });
    expect(
      await failureOf(client, "remove_promotion_code", {
        affiliateId: affiliate.id,
        assignmentId: crypto.randomUUID(),
      }),
    ).toMatch(/returned 404 \(assignment_not_found\)/);
  });

  it("reads the embed and the Stripe check, and replaces the embed secret", async () => {
    const { client, programId } = await company();
    expect(
      await callJson(client, "get_embed_settings", { programId }),
    ).toMatchObject({ secretCreatedAt: null });
    expect(await callJson(client, "get_reconciliation")).toEqual({ run: null });
    const { secret } = z
      .object({ secret: z.string().min(16) })
      .parse(await callJson(client, "rotate_embed_secret", { programId }));
    expect(secret).toBeTruthy();
    expect(
      await callJson(client, "get_embed_settings", { programId }),
    ).toMatchObject({ secretCreatedAt: expect.any(String) });
  });

  it("reads imports and passes on why a correction was refused", async () => {
    const { client } = await company();
    expect(await callJson(client, "get_import_history")).toMatchObject({
      runs: [],
      balances: [],
    });
    expect(
      await failureOf(client, "get_imported_customer", {
        customerId: crypto.randomUUID(),
      }),
    ).toMatch(/returned 404/);
    expect(
      await failureOf(client, "reverse_opening_balance", {
        recordId: crypto.randomUUID(),
        reason: "Paid on the old platform",
      }),
    ).toMatch(/^Day One Partner API returned 409 \(reversal_conflict\)\. \S/);
    expect(
      await failureOf(client, "release_opening_balance", {
        recordId: crypto.randomUUID(),
        reason: "Reconciled",
        confirmPayable: true,
      }),
    ).toMatch(/returned 409 \(release_conflict\)\. \S/);
  });

  it("relays where the API found a bad argument", async () => {
    const { client } = await company();
    expect(
      await failureOf(client, "get_stats", { tz: "Mars/Olympus_Mons" }),
    ).toBe(
      "Day One Partner API returned 400 (invalid_request). query.tz: Unknown time zone",
    );
  });
});

describe("export tools", () => {
  it("returns a CSV with its header row", async () => {
    const { client, affiliate } = await company();
    const csv = textOf(
      await client.callTool({ name: "export_affiliates", arguments: {} }),
    );
    const [header, row] = csv.split("\r\n");
    expect(header?.split(",").slice(0, 5)).toEqual([
      "affiliate_id",
      "program_id",
      "program_name",
      "name",
      "email",
    ]);
    expect(row).toContain(affiliate.id);
  });

  it(`stops at ${MCP_EXPORT_ROWS} rows and says so`, async () => {
    const { client, workspaceId, affiliate } = await company();
    await t.deps.db.insert(referrals).values(
      Array.from({ length: MCP_EXPORT_ROWS + 1 }, (_, i) => ({
        workspaceId,
        programId: affiliate.programId,
        affiliateId: affiliate.id,
        livemode: false,
        stripeCustomerId: `cus_${i}`,
        source: "checkout" as const,
      })),
    );
    const result = await client.callTool({
      name: "export_customers",
      arguments: {},
    });
    const [csv, note] = z
      .array(z.object({ text: z.string() }))
      .parse(result.content);
    expect(csv?.text.split("\r\n")).toHaveLength(MCP_EXPORT_ROWS + 2);
    expect(note?.text).toMatch(/^Only the first 5,000 rows/);

    const all = textOf(
      await client.callTool({
        name: "export_customers",
        arguments: { to: "2000-01-01" },
      }),
    );
    expect(all.split("\r\n")).toHaveLength(2);
  });

  it("counts records, not lines inside quoted fields", () => {
    const text = 'a,b\r\n"x\r\ny",1\r\nz,2\r\n';
    expect(firstRecords(text, 2)).toEqual({
      text: 'a,b\r\n"x\r\ny",1\r\n',
      more: true,
    });
    expect(firstRecords(text, 3)).toEqual({ text, more: false });
  });
});
