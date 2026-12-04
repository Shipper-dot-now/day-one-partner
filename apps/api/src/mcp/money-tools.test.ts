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
import { seedCommission } from "../test/commissions.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { callJson, connectAgent, textOf } from "../test/mcp.ts";
import { payoutCompany, setProfile } from "../test/payouts.ts";
import { parsed } from "../test/programs.ts";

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

/** Ada's company, with an owner's agent connected by API key. */
async function companyAgent() {
  const company = await payoutCompany(t);
  const { key } = await parsed(
    company.request("/api-keys", "POST", { name: "Agent" }),
    z.object({ key: z.string() }),
  );
  return { ...company, client: await connectAgent(t, { key, clients }) };
}

const Commissions = z.object({
  commissions: z.array(z.object({ id: z.uuid(), status: z.string() })),
  nextBefore: z.uuid().nullable(),
});
const Adjustment = z.object({
  id: z.uuid(),
  amount: z.object({ amount: z.string(), currency: z.string() }),
});
const Batch = z.object({
  batch: z.object({
    id: z.uuid(),
    payouts: z.array(z.object({ id: z.uuid(), status: z.string() })),
  }),
});

describe("MCP commission and payout tools", () => {
  it("reviews commissions, and leaves adjusting them to the dashboard", async () => {
    const { client, workspaceId, request } = await companyAgent();
    const held = await seedCommission(t, {
      workspaceId,
      amount: 1_000n,
      paidDaysAgo: 2,
      review: "held",
    });
    const page = Commissions.parse(
      await callJson(client, "list_commissions", { held: true }),
    );
    expect(page.commissions).toEqual([
      expect.objectContaining({ id: held.id, status: "held" }),
    ]);

    expect(
      await callJson(client, "review_commission", {
        commissionId: held.id,
        decision: "approve",
      }),
    ).toEqual({ commissionId: held.id, decision: "approve", reviewed: true });
    const again = await client.callTool({
      name: "review_commission",
      arguments: { commissionId: held.id, decision: "reject" },
    });
    expect(again.isError).toBe(true);
    expect(textOf(again)).toMatch(/409 \(not_held\)/);

    // Adjusting moves money: no tool for it, only the owner in the dashboard.
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).not.toContain("adjust_commission");
    const made = await parsed(
      request(`/commissions/${held.id}/adjustments`, "POST", {
        id: crypto.randomUUID(),
        amount: { amount: "-250", currency: "USD" },
        reason: "Partial refund agreed by email",
      }),
      Adjustment,
    );
    expect(
      await callJson(client, "get_commission", { commissionId: held.id }),
    ).toMatchObject({
      adjustments: [expect.objectContaining({ id: made.id })],
    });
    expect(await callJson(client, "get_commission_totals")).toEqual({
      totals: [expect.objectContaining({ currency: "USD", pending: "750" })],
    });
    expect(await callJson(client, "list_opening_balances")).toEqual({
      balances: [],
    });
  });

  it("batches, files and records payouts", async () => {
    const c = await companyAgent();
    const { client } = c;
    const nobody = await client.callTool({ name: "create_payout_batch" });
    expect(nobody.isError).toBe(true);
    expect(textOf(nobody)).toMatch(/409 \(nothing_to_pay\)/);

    await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 2_000n,
      paidDaysAgo: 40,
    });
    await setProfile(t, c.ada);
    expect(await callJson(client, "list_payable")).toEqual({
      payable: [
        expect.objectContaining({ due: { amount: "2000", currency: "USD" } }),
      ],
    });
    const { batch } = Batch.parse(
      await callJson(client, "create_payout_batch"),
    );
    const file = await client.callTool({
      name: "get_payout_file",
      arguments: { batchId: batch.id, format: "csv", currency: "USD" },
    });
    expect(file.isError).not.toBe(true);
    expect(textOf(file)).toContain("ada@pay.test");

    expect(
      await callJson(client, "mark_payout_batch_paid", { batchId: batch.id }),
    ).toEqual({ paid: 1 });
    const payoutId = batch.payouts[0]?.id ?? "";
    const cancel = await client.callTool({
      name: "cancel_payout",
      arguments: { payoutId },
    });
    expect(textOf(cancel)).toMatch(/409 \(payout_not_pending\)/);
    expect(
      await callJson(client, "mark_payout_returned", { payoutId }),
    ).toEqual({ payoutId, status: "returned" });
    const { batches } = z
      .object({ batches: z.array(Batch.shape.batch) })
      .parse(await callJson(client, "list_payout_batches"));
    expect(batches[0]?.payouts[0]?.status).toBe("returned");
  });
});
