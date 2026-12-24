import { commissions, ledgerEntries, programs, providerEvents } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CommissionDetailJson } from "../commissions/detail-json.ts";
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
const get = (c: Company, id: string, cookie = c.cookie) =>
  t.app.request(`${c.base}/commissions/${id}`, asUser(cookie, "GET"));
const detail = (c: Company, id: string) =>
  parsed(get(c, id), CommissionDetailJson);
const percentage = {
  reward: { type: "percentage", basisPoints: 2000 },
  duration: { type: "months", months: 12 },
};

async function fixture() {
  const c = await commissionCompany(t);
  const commission = await seedCommission(t, {
    workspaceId: c.workspaceId,
    amount: 980n,
    paidDaysAgo: 2,
    review: "held",
  });
  return { c, commission };
}
const review = (c: Company, id: string, decision: "approve" | "reject") =>
  t.app.request(
    `${c.base}/commissions/${id}/review`,
    asUser(c.cookie, "POST", { decision }),
  );

describe("commission details", () => {
  it("shows the original rule and tax-exclusive base despite later program changes", async () => {
    const { c, commission } = await fixture();
    await t.deps.db
      .update(commissions)
      .set({ rule: percentage, baseAmount: 4000n })
      .where(eq(commissions.id, commission.id));
    await t.deps.db
      .update(programs)
      .set({ commissionBasisPoints: 5000 })
      .where(eq(programs.id, c.program.id));
    const result = await detail(c, commission.id);
    expect(result.rule).toEqual(percentage);
    expect(result.base).toEqual({ amount: "4000", currency: "USD" });
    expect(result.commission).toMatchObject({
      id: commission.id,
      status: "held",
      earned: { amount: "980", currency: "USD" },
      sale: { amount: "4900", currency: "USD" },
      stripeInvoiceId: commission.stripeInvoiceId,
    });
    expect(result.review).toBeNull();
  });

  it("reads flat snapshots exactly and reports absent legacy snapshots honestly", async () => {
    const { c, commission } = await fixture();
    expect((await detail(c, commission.id)).rule).toBeNull();
    await t.deps.db
      .update(commissions)
      .set({
        rule: {
          reward: { type: "flat", amount: "9007199254740993", currency: "EUR" },
          duration: { type: "once" },
        },
      })
      .where(eq(commissions.id, commission.id));
    expect((await detail(c, commission.id)).rule).toEqual({
      reward: {
        type: "flat",
        amount: { amount: "9007199254740993", currency: "EUR" },
      },
      duration: { type: "once" },
    });
  });

  it("keeps flat reward currency separate from the sale and rejects malformed snapshots", async () => {
    const c = await commissionCompany(t);
    const commission = await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 500n,
      paidDaysAgo: 2,
      currency: "EUR",
    });
    const rule = {
      reward: { type: "flat", amount: "500", currency: "EUR" },
      duration: { type: "once" },
    };
    await t.deps.db
      .update(commissions)
      .set({ saleCurrency: "USD", rule })
      .where(eq(commissions.id, commission.id));
    const result = await detail(c, commission.id);
    expect(result.base.currency).toBe("USD");
    expect(result.commission.net).toEqual({ amount: "500", currency: "EUR" });
    expect(result.rule?.reward).toEqual({
      type: "flat",
      amount: { amount: "500", currency: "EUR" },
    });
    await t.deps.db
      .update(commissions)
      .set({
        rule: { ...rule, reward: { ...rule.reward, currency: "invalid" } },
      })
      .where(eq(commissions.id, commission.id));
    expect((await detail(c, commission.id)).rule).toBeNull();
  });

  it("returns every adjustment in stable recording order with exact net and safe event references", async () => {
    const c = await commissionCompany(t);
    const earned = 9007199254740993n;
    const commission = await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: earned,
      paidDaysAgo: 40,
    });
    const [event] = await t.deps.db
      .insert(providerEvents)
      .values({
        workspaceId: c.workspaceId,
        provider: "stripe",
        providerEventId: "evt_refund",
        livemode: false,
        type: "charge.refunded",
        payload: { private: "must not escape" },
      })
      .returning();
    if (!event) throw new Error("No event");
    for (const [kind, amount] of [
      ["refund", -500n],
      ["refund_reversed", 100n],
      ["dispute", -200n],
      ["dispute_reinstated", 200n],
    ] as const) {
      await t.deps.db.insert(ledgerEntries).values({
        workspaceId: c.workspaceId,
        affiliateId: commission.affiliateId,
        commissionId: commission.id,
        livemode: false,
        kind,
        amount,
        currency: "USD",
        stripeAmount: amount * -5n,
        stripeObjectId: `re_${kind}`,
        providerEventId: event.id,
        idempotencyKey: kind,
        createdAt: new Date("2100-01-01T00:00:00Z"),
      });
    }
    const result = await detail(c, commission.id);
    expect(result.commission.net.amount).toBe((earned - 400n).toString());
    expect(result.entries.map((entry) => entry.kind)).toEqual([
      "earned",
      "refund",
      "refund_reversed",
      "dispute",
      "dispute_reinstated",
    ]);
    expect(result.entries[1]).toMatchObject({
      amount: { amount: "-500", currency: "USD" },
      stripeAmount: { amount: "2500", currency: "USD" },
      stripeObjectId: "re_refund",
      stripeEventId: "evt_refund",
    });
    expect(JSON.stringify(result)).not.toContain("must not escape");
    expect(await detail(c, commission.id)).toEqual(result);
    expect(
      await t.deps.db
        .select()
        .from(ledgerEntries)
        .where(eq(ledgerEntries.commissionId, commission.id)),
    ).toHaveLength(5);
  });

  it("includes approval actor/time and retains the original reason for review", async () => {
    const { c, commission } = await fixture();
    expect((await review(c, commission.id, "approve")).status).toBe(204);
    const result = await detail(c, commission.id);
    expect(result.review).toMatchObject({
      decision: "approved",
      by: { name: "Test User" },
    });
    expect(result.review?.at).toBeTruthy();
    expect(result.commission.status).toBe("pending");
    expect(result.commission.reviewReason).toBe(commission.reviewReason);
    expect(result.entries).toHaveLength(1);
  });

  it("shows rejection alongside the immutable money adjustment", async () => {
    const { c, commission } = await fixture();
    await review(c, commission.id, "reject");
    const result = await detail(c, commission.id);
    expect(result.review?.decision).toBe("rejected");
    expect(result.commission).toMatchObject({
      status: "rejected",
      net: { amount: "0", currency: "USD" },
    });
    expect(
      result.entries.map((entry) => [entry.kind, entry.amount.amount]),
    ).toEqual([
      ["earned", "980"],
      ["rejected", "-980"],
    ]);
  });

  it("enforces workspace access, mode and input validation", async () => {
    const { c, commission } = await fixture();
    const member = await addMember(t, {
      workspaceId: c.workspaceId,
      email: "reader@x.test",
      role: "member",
    });
    expect((await get(c, commission.id, member)).status).toBe(200);
    expect((await get(c, crypto.randomUUID())).status).toBe(404);
    expect((await get(c, "bad-id")).status).toBe(400);
    expect(
      (await t.app.request(`${c.base}/commissions/${commission.id}`)).status,
    ).toBe(401);
    const other = await commissionCompany(t);
    expect((await get(other, commission.id)).status).toBe(404);
    expect((await get(c, commission.id, other.cookie)).status).toBe(404);
    await t.deps.db
      .update(commissions)
      .set({ livemode: true })
      .where(eq(commissions.id, commission.id));
    expect((await get(c, commission.id)).status).toBe(404);
  });
});

it("returns the saved introductory payment count alongside the monthly duration", async () => {
  const { c, commission } = await fixture();
  const rule = {
    ...percentage,
    initialReward: { basisPoints: 4250, payments: 3 },
  };
  await t.deps.db
    .update(commissions)
    .set({ rule: { ...rule, saleId: "ch_saved" } })
    .where(eq(commissions.id, commission.id));
  expect((await detail(c, commission.id)).rule).toEqual(rule);
});

it("keeps a replaced held award visible but closed to review and adjustment", async () => {
  const { c, commission } = await fixture();
  await t.deps.db
    .update(commissions)
    .set({ reassignedAt: new Date() })
    .where(eq(commissions.id, commission.id));
  await t.deps.db.insert(ledgerEntries).values({
    workspaceId: c.workspaceId,
    affiliateId: commission.affiliateId,
    commissionId: commission.id,
    livemode: false,
    kind: "superseded",
    amount: -commission.amount,
    currency: "USD",
    idempotencyKey: `superseded:${commission.id}`,
  });
  const adjust = await t.app.request(
    `${c.base}/commissions/${commission.id}/adjustments`,
    asUser(c.cookie, "POST", {
      id: crypto.randomUUID(),
      amount: { amount: "100", currency: "USD" },
      reason: "A stale request",
    }),
  );
  expect(adjust.status).toBe(409);
  expect((await review(c, commission.id, "approve")).status).toBe(409);
  const page = await t.app.request(
    `${c.base}/commissions?held=true`,
    asUser(c.cookie, "GET"),
  );
  expect(await page.json()).toMatchObject({ commissions: [] });
  expect((await detail(c, commission.id)).commission).toMatchObject({
    status: "reversed",
    net: { amount: "0" },
  });
});
