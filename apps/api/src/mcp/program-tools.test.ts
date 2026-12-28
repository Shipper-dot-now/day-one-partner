import { resetDatabase } from "@dop/db/testing";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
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

const rule = {
  reward: { type: "percentage", basisPoints: 3_000 },
  duration: { type: "lifetime" },
};
const Page = z.object({
  affiliates: z.array(
    z.object({ id: z.uuid(), status: z.string(), commission: z.unknown() }),
  ),
  pending: z.number(),
});

/** A workspace whose program has one applicant, waiting for approval. */
async function withApplicant(role: "owner" | "member" = "owner") {
  const company = await workspaceWithKey(t, role);
  const applicant = await signUp(t.app, `ada-${crypto.randomUUID()}@x.test`);
  await t.app.request(
    `/v1/programs/${company.slug}/applications`,
    asUser(applicant, "POST", {}),
  );
  const client = await connectAgent(t, { key: company.key, clients });
  const programs = z
    .object({ programs: z.array(z.object({ id: z.uuid() })) })
    .parse(await callJson(client, "list_programs"));
  const programId = programs.programs[0]?.id ?? "";
  return { ...company, client, programId };
}

describe("MCP program tools", () => {
  it("marks reads read-only and money declarations destructive", async () => {
    const { client } = await withApplicant();
    const { tools } = await client.listTools();
    const hints = Object.fromEntries(
      tools.map((tool) => [
        tool.name,
        [tool.annotations?.readOnlyHint, tool.annotations?.destructiveHint],
      ]),
    );
    for (const name of [
      "get_program",
      "get_stats",
      "get_report",
      "list_affiliates",
      "list_commissions",
      "get_commission",
      "get_commission_totals",
      "list_opening_balances",
      "list_payable",
      "list_payout_batches",
      "get_payout_file",
      "preview_balance_update",
    ])
      expect(hints[name], name).toEqual([true, false]);
    for (const name of [
      "create_program",
      "update_program",
      "decide_affiliate",
      "set_affiliate_rate",
      "remove_affiliate_rate",
      "create_payout_batch",
    ])
      expect(hints[name], name).toEqual([false, false]);
    for (const name of [
      "credit_customer",
      "review_commission",
      "mark_payout_batch_paid",
      "cancel_payout",
      "mark_payout_returned",
      "apply_balance_update",
    ])
      expect(hints[name], name).toEqual([false, true]);
  });

  it("creates and changes programs, and reads their stats", async () => {
    const { client } = await withApplicant();
    const created = z
      .object({ id: z.uuid(), approval: z.string(), holdDays: z.number() })
      .parse(
        await callJson(client, "create_program", {
          name: "Beta Partners",
          slug: `beta-${crypto.randomUUID().slice(0, 8)}`,
          websiteUrl: "https://beta.example",
          commission: rule,
        }),
      );
    expect(created).toMatchObject({ approval: "manual", holdDays: 30 });

    const tiers = [{ customers: 10, basisPoints: 4_000 }];
    await callJson(client, "update_program", {
      programId: created.id,
      holdDays: 14,
      commissionTiers: tiers,
      commissionEmails: false,
    });
    expect(
      await callJson(client, "get_program", { programId: created.id }),
    ).toMatchObject({
      name: "Beta Partners",
      holdDays: 14,
      commission: rule,
      commissionTiers: tiers,
      commissionEmails: false,
    });

    const missing = await client.callTool({
      name: "get_program",
      arguments: { programId: crypto.randomUUID() },
    });
    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toMatch(/404 \(program_not_found\)/);

    const invalid = await client.callTool({
      name: "update_program",
      arguments: { programId: created.id, cookieDays: 0 },
    });
    expect(invalid.isError).toBe(true);

    const stats = await callJson(client, "get_stats", {
      days: "7",
      programId: created.id,
    });
    expect(stats).toMatchObject({
      totals: { clicks: 0, referredCustomers: 0 },
    });

    const report = await callJson(client, "get_report", {
      by: "referrer",
      from: "2026-11-01",
      to: "2026-11-30",
      programId: created.id,
    });
    expect(report).toMatchObject({
      by: "referrer",
      range: { from: "2026-11-01", to: "2026-11-30", days: 30 },
      previousRange: { from: "2026-10-02", to: "2026-10-31" },
      totals: { clicks: 0, payingCustomers: 0 },
      rows: [],
    });
    const tooLong = await client.callTool({
      name: "get_report",
      arguments: { from: "2025-01-01", to: "2026-11-30" },
    });
    expect(tooLong.isError).toBe(true);
    expect(textOf(tooLong)).toMatch(/range_too_long/);
  });

  it("reviews affiliates and sets their custom rate", async () => {
    const { client, programId } = await withApplicant();
    const pending = Page.parse(
      await callJson(client, "list_affiliates", {
        programId,
        status: "pending",
      }),
    );
    expect(pending.pending).toBe(1);
    const affiliateId = pending.affiliates[0]?.id ?? "";

    expect(
      await callJson(client, "decide_affiliate", {
        affiliateId,
        decision: "approve",
      }),
    ).toEqual({ affiliateId, decision: "approve", recorded: true });
    const refused = await client.callTool({
      name: "decide_affiliate",
      arguments: { affiliateId, decision: "reject" },
    });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toMatch(/409 \(decision_not_applicable\)/);

    expect(
      await callJson(client, "set_affiliate_rate", {
        affiliateId,
        commission: rule,
      }),
    ).toEqual(rule);
    const approved = Page.parse(
      await callJson(client, "list_affiliates", { programId }),
    );
    expect(approved.affiliates).toEqual([
      expect.objectContaining({ status: "approved", commission: rule }),
    ]);
    await callJson(client, "remove_affiliate_rate", { affiliateId });
    const after = Page.parse(
      await callJson(client, "list_affiliates", { programId }),
    );
    expect(after.affiliates[0]?.commission).toBeNull();
  });

  it("surfaces an import's refusal as a tool error", async () => {
    const { client } = await withApplicant();
    const preview = await client.callTool({
      name: "preview_balance_update",
      arguments: { connectorId: crypto.randomUUID() },
    });
    expect(preview.isError).toBe(true);
    expect(textOf(preview)).toMatch(/^Day One Partner API returned 404 /);
  });

  it("lets a member's key read but not change anything", async () => {
    const { client, programId } = await withApplicant("member");
    const page = Page.parse(
      await callJson(client, "list_affiliates", { programId }),
    );
    const affiliateId = page.affiliates[0]?.id ?? "";
    for (const [name, args] of [
      ["decide_affiliate", { affiliateId, decision: "approve" }],
      ["update_program", { programId, holdDays: 0 }],
      ["create_payout_batch", {}],
    ] as const) {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError, name).toBe(true);
      expect(textOf(result)).toBe(
        "Day One Partner API returned 403 (forbidden).",
      );
    }
    expect(await callJson(client, "get_commission_totals")).toEqual({
      totals: [],
    });
  });
});
