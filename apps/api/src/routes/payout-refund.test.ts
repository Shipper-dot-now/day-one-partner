import { ledgerEntries } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { seedCommission } from "../test/commissions.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import {
  newBatch,
  payoutCompany,
  paypal,
  refund,
  setProfile,
  totals,
} from "../test/payouts.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

it.each([
  ["paypal", 980n],
  ["wise", 490n],
] as const)(
  "blocks the first %s file and retries when a refund makes a reservation too large",
  async (method, reversed) => {
    const c = await payoutCompany(t);
    const sale = { workspaceId: c.workspaceId, amount: 980n, paidDaysAgo: 40 };
    const first = await seedCommission(t, sale);
    await seedCommission(t, { ...sale, currency: "EUR" });
    await setProfile(t, c.ada, { ...paypal, method });
    const batch = await newBatch(c);
    await refund(t, first, reversed);
    await t.deps.db.insert(ledgerEntries).values({
      workspaceId: c.workspaceId,
      affiliateId: first.affiliateId,
      livemode: true,
      amount: 980n,
      currency: "USD",
      kind: "opening_balance",
      idempotencyKey: "live",
    });
    const file = (format: string, currency = "USD") =>
      c.request(
        `/payout-batches/${batch.id}/files/${format}?currency=${currency}`,
      );
    const payout = batch.payouts.find((p) => p.amount.currency === "USD");
    if (!payout) throw new Error("Missing payout");
    for (const format of [method, "csv", method]) {
      const response = await file(format);
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({
        error: "stale_payout",
        problems: [expect.stringContaining(payout.id)],
      });
    }
    expect((await file(method, "EUR")).status).toBe(200);
    expect(
      (await c.request(`/payouts/${payout.id}/cancel`, "POST")).status,
    ).toBe(204);
    if (reversed === 490n) {
      expect((await newBatch(c)).payouts.map((p) => p.amount.amount)).toEqual([
        "490",
      ]);
    } else {
      expect((await c.request("/payout-batches", "POST")).status).toBe(409);
    }
  },
);

it("keeps a covered reservation and records an earlier transfer after a later refund", async () => {
  const c = await payoutCompany(t);
  const sale = { workspaceId: c.workspaceId, amount: 980n, paidDaysAgo: 40 };
  const first = await seedCommission(t, sale);
  await setProfile(t, c.ada);
  const batch = await newBatch(c);
  await seedCommission(t, { ...sale, amount: 100n });
  const path = `/payout-batches/${batch.id}`;
  expect(
    await (await c.request(`${path}/files/paypal?currency=USD`)).text(),
  ).toContain("9.80");
  await refund(t, first, 980n);
  expect((await c.request(`${path}/files/paypal?currency=USD`)).status).toBe(
    409,
  );
  expect(await (await c.request(`${path}/paid`, "POST", {})).json()).toEqual({
    paid: 1,
  });
  expect((await totals(c))[0]).toMatchObject({ due: "-880", paid: "980" });
  expect(
    await (await c.request(`${path}/files/csv?currency=USD`)).text(),
  ).toContain("9.80");
});

it("only lets a settled cent cover a Wise shortfall on retry", async () => {
  const c = await payoutCompany(t);
  const sale = { workspaceId: c.workspaceId, amount: 3141n, paidDaysAgo: 40 };
  const earned = await seedCommission(t, sale);
  await setProfile(t, c.ada, { ...paypal, method: "wise" });
  const batch = await newBatch(c);
  const file = () =>
    c.request(`/payout-batches/${batch.id}/files/wise?currency=USD`);
  await refund(t, earned, 1n);
  await seedCommission(t, { ...sale, paidDaysAgo: 1 });
  await seedCommission(t, { ...sale, review: "held" });
  expect((await file()).status).toBe(409);
  await seedCommission(t, { ...sale, amount: 1n });
  const restored = await file();
  expect(restored.status).toBe(200);
  expect(await restored.text()).toContain("31.41");
});

it("allows a PayPal refund within the unpaid HUF fraction then blocks one more minor unit", async () => {
  const c = await payoutCompany(t);
  const first = await seedCommission(t, {
    workspaceId: c.workspaceId,
    amount: 12399n,
    currency: "HUF",
    paidDaysAgo: 40,
  });
  await setProfile(t, c.ada);
  const batch = await newBatch(c);
  expect(batch.payouts[0]?.amount.amount).toBe("12300");
  const file = () =>
    c.request(`/payout-batches/${batch.id}/files/paypal?currency=HUF`);
  await refund(t, first, 99n);
  expect((await file()).status).toBe(200);
  await refund(t, first, 1n);
  expect((await file()).status).toBe(409);
});
