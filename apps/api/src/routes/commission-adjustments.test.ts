import { commissionAdjustments, ledgerEntries, payables } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { z } from "@hono/zod-openapi";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  CommissionAdjustmentJson,
  CommissionDetailJson,
} from "../commissions/detail-json.ts";
import { CommissionJson, CommissionTotalsJson } from "../commissions/json.ts";
import { COMMISSION_COLUMNS, commissionPages } from "../exports/commissions.ts";
import { commissionCompany } from "../test/commission-company.ts";
import { seedCommission } from "../test/commissions.ts";
import { addMember, createTestApp, type TestApp } from "../test/harness.ts";
import { asUser, parsed } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

type Company = Awaited<ReturnType<typeof commissionCompany>>;
const Totals = z.object({ totals: z.array(CommissionTotalsJson) });
const Page = z.object({ commissions: z.array(CommissionJson) });

function adjust(
  c: Company,
  commissionId: string,
  body: { id?: string; amount: string; currency?: string; reason?: string },
  cookie = c.cookie,
) {
  return t.app.request(
    `${c.base}/commissions/${commissionId}/adjustments`,
    asUser(cookie, "POST", {
      id: body.id ?? crypto.randomUUID(),
      amount: { amount: body.amount, currency: body.currency ?? "USD" },
      reason: body.reason ?? "Agreed bonus for the launch deal",
    }),
  );
}
const detail = (c: Company, id: string) =>
  parsed(
    t.app.request(`${c.base}/commissions/${id}`, asUser(c.cookie, "GET")),
    CommissionDetailJson,
  );
const totals = async (c: Company) =>
  (
    await parsed(
      t.app.request(`${c.base}/commissions/totals`, asUser(c.cookie, "GET")),
      Totals,
    )
  ).totals;
const adjustmentEntries = (commissionId: string) =>
  t.deps.db
    .select()
    .from(ledgerEntries)
    .where(
      and(
        eq(ledgerEntries.commissionId, commissionId),
        eq(ledgerEntries.kind, "adjustment"),
      ),
    );

async function fixture(
  overrides: Partial<Parameters<typeof seedCommission>[1]> = {},
) {
  const c = await commissionCompany(t);
  const commission = await seedCommission(t, {
    workspaceId: c.workspaceId,
    amount: 1_000n,
    paidDaysAgo: 2,
    ...overrides,
  });
  return { c, commission };
}

describe("adjusting a commission", () => {
  it("raises and lowers it with new ledger entries, recording who and why", async () => {
    const { c, commission } = await fixture();
    const up = await adjust(c, commission.id, { amount: "250" });
    expect(up.status).toBe(201);
    const created = CommissionAdjustmentJson.parse(await up.json());
    expect(created).toMatchObject({
      amount: { amount: "250", currency: "USD" },
      reason: "Agreed bonus for the launch deal",
      by: { name: expect.any(String) },
    });
    const down = await adjust(c, commission.id, {
      amount: "-400",
      reason: "Wrong plan was counted",
    });
    expect(down.status).toBe(201);

    const result = await detail(c, commission.id);
    expect(result.commission).toMatchObject({
      earned: { amount: "1000", currency: "USD" },
      net: { amount: "850", currency: "USD" },
      status: "pending",
    });
    expect(result.adjustments.map((a) => [a.amount.amount, a.reason])).toEqual([
      ["250", "Agreed bonus for the launch deal"],
      ["-400", "Wrong plan was counted"],
    ]);
    expect(result.entries.map((e) => [e.kind, e.amount.amount])).toEqual([
      ["earned", "1000"],
      ["adjustment", "250"],
      ["adjustment", "-400"],
    ]);
    expect(result.adjustments[0]?.entryId).toBe(result.entries[1]?.id);
    const page = await parsed(
      t.app.request(`${c.base}/commissions`, asUser(c.cookie, "GET")),
      Page,
    );
    expect(page.commissions[0]?.net).toEqual({
      amount: "850",
      currency: "USD",
    });
  });

  it("never takes what's left below zero", async () => {
    const { c, commission } = await fixture({ refunded: 600n });
    const below = await adjust(c, commission.id, { amount: "-401" });
    expect(below.status).toBe(409);
    expect(await below.json()).toMatchObject({ error: "below_zero" });
    expect(await adjustmentEntries(commission.id)).toEqual([]);
    // Exactly what's left is fine: nothing is owed on it any more.
    expect((await adjust(c, commission.id, { amount: "-400" })).status).toBe(
      201,
    );
    expect((await detail(c, commission.id)).commission).toMatchObject({
      net: { amount: "0", currency: "USD" },
      status: "reversed",
    });
    expect((await adjust(c, commission.id, { amount: "-1" })).status).toBe(409);
  });

  it("refuses rejected commissions, and rejecting takes adjustments back too", async () => {
    const { c, commission } = await fixture({ review: "held" });
    expect((await adjust(c, commission.id, { amount: "500" })).status).toBe(
      201,
    );
    expect(await totals(c)).toEqual([
      { currency: "USD", pending: "0", due: "0", held: "1500", paid: "0" },
    ]);
    const rejected = await t.app.request(
      `${c.base}/commissions/${commission.id}/review`,
      asUser(c.cookie, "POST", { decision: "reject" }),
    );
    expect(rejected.status).toBe(204);
    expect((await detail(c, commission.id)).commission.net.amount).toBe("0");
    const refused = await adjust(c, commission.id, { amount: "100" });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: "rejected" });
  });

  it("replays the same id without a second entry, and refuses it for a different change", async () => {
    const { c, commission } = await fixture();
    const id = crypto.randomUUID();
    const first = await adjust(c, commission.id, { id, amount: "300" });
    const again = await adjust(c, commission.id, { id, amount: "300" });
    expect(first.status).toBe(201);
    expect(again.status).toBe(201);
    expect(await again.json()).toEqual(await first.json());
    const entries = await adjustmentEntries(commission.id);
    expect(entries.map((e) => [e.amount, e.idempotencyKey])).toEqual([
      [300n, `adjustment:${id}`],
    ]);
    const changed = await adjust(c, commission.id, { id, amount: "301" });
    expect(changed.status).toBe(409);
    expect(await changed.json()).toMatchObject({ error: "id_conflict" });
    const other = await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 500n,
      paidDaysAgo: 2,
    });
    expect((await adjust(c, other.id, { id, amount: "300" })).status).toBe(409);
    expect(await t.deps.db.select().from(commissionAdjustments)).toHaveLength(
      1,
    );
  });

  it("takes amounts only in the commission's currency, and never zero", async () => {
    const { c, commission } = await fixture();
    const euros = await adjust(c, commission.id, {
      amount: "100",
      currency: "EUR",
    });
    expect(euros.status).toBe(422);
    expect(await euros.json()).toMatchObject({ error: "currency_mismatch" });
    for (const amount of ["0", "-0", "1.5", "abc"])
      expect((await adjust(c, commission.id, { amount })).status).toBe(400);
    expect(
      (await adjust(c, commission.id, { amount: "5", reason: " " })).status,
    ).toBe(400);
    expect(await adjustmentEntries(commission.id)).toEqual([]);
  });

  it("is for owners and admins of the commission's own workspace", async () => {
    const { c, commission } = await fixture();
    const member = await addMember(t, {
      workspaceId: c.workspaceId,
      email: `m-${crypto.randomUUID()}@x.test`,
      role: "member",
    });
    expect(
      (await adjust(c, commission.id, { amount: "10" }, member)).status,
    ).toBe(403);
    const admin = await addMember(t, {
      workspaceId: c.workspaceId,
      email: `a-${crypto.randomUUID()}@x.test`,
      role: "admin",
    });
    expect(
      (await adjust(c, commission.id, { amount: "10" }, admin)).status,
    ).toBe(201);
    const other = await commissionCompany(t);
    expect((await adjust(other, commission.id, { amount: "10" })).status).toBe(
      404,
    );
  });
});

describe("adjusted balances", () => {
  it("count an adjustment as pending or due with its commission", async () => {
    const { c, commission: pending } = await fixture();
    const due = await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 2_000n,
      paidDaysAgo: 40,
    });
    await adjust(c, pending.id, { amount: "200" });
    await adjust(c, due.id, { amount: "-500" });
    expect(await totals(c)).toEqual([
      { currency: "USD", pending: "1200", due: "1500", held: "0", paid: "0" },
    ]);
    const owed = await payables(t.deps.db, {
      workspaceId: c.workspaceId,
      livemode: false,
      now: new Date(),
    });
    expect(owed.map((p) => [p.balance.pending, p.balance.due])).toEqual([
      [1200n, 1500n],
    ]);
  });
});

it("includes rate corrections in the export net but only hand changes in adjustments", async () => {
  const { c, commission } = await fixture();
  expect((await adjust(c, commission.id, { amount: "125" })).status).toBe(201);
  await t.deps.db.insert(ledgerEntries).values({
    workspaceId: c.workspaceId,
    commissionId: commission.id,
    affiliateId: commission.affiliateId,
    kind: "adjustment",
    livemode: false,
    amount: -300n,
    currency: "USD",
    idempotencyKey: `initial-rate:${commission.id}`,
  });
  const page = await commissionPages(t.deps.db, {
    workspaceId: c.workspaceId,
    livemode: false,
    now: new Date(),
  })({ after: null, size: 10 });
  const row = page.rows[0];
  expect(row?.[COMMISSION_COLUMNS.indexOf("net_amount_minor")]).toBe("825");
  expect(row?.[COMMISSION_COLUMNS.indexOf("adjustments_total_minor")]).toBe(
    "125",
  );
});
