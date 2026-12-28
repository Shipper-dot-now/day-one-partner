import { payoutAccounts, payouts } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seedCommission } from "../test/commissions.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import {
  newBatch,
  type PayoutCompany,
  payoutCompany,
  refund,
  setProfile,
} from "../test/payouts.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({
    // PayPal's token answer, so connecting works.
    providerFetch: () =>
      Promise.resolve(
        Response.json({
          access_token: "t",
          app_id: "APP-1",
          scope: "https://uri.paypal.com/payments/payouts",
        }),
      ),
  });
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

/** A company with PayPal connected, owing Ada 9.80 USD by PayPal, in a batch. */
async function connectedBatch(c: PayoutCompany) {
  const sale = await seedCommission(t, {
    workspaceId: c.workspaceId,
    amount: 980n,
    paidDaysAgo: 40,
  });
  await setProfile(t, c.ada);
  const connected = await c.request("/automatic-payouts/paypal", "PUT", {
    clientId: "client-id",
    clientSecret: "client-secret",
  });
  expect(connected.status).toBe(200);
  return { sale, batch: await newBatch(c) };
}

const send = (c: PayoutCompany, batchId: string) =>
  c.request(`/payout-batches/${batchId}/send`, "POST", { provider: "paypal" });

describe("sending a batch through PayPal", () => {
  it("never sends payouts already in a PayPal file the company may have paid", async () => {
    const c = await payoutCompany(t);
    const { batch } = await connectedBatch(c);
    const path = `/payout-batches/${batch.id}/files`;

    // The plain CSV is only a record: it pays no one.
    expect((await c.request(`${path}/csv?currency=USD`)).status).toBe(200);
    expect((await c.request(`${path}/paypal?currency=USD`)).status).toBe(200);

    const refused = await send(c, batch.id);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({
      error: "in_payment_file",
      problems: [expect.stringContaining("mark it paid")],
    });
    const [row] = await t.deps.db
      .select()
      .from(payouts)
      .where(eq(payouts.batchId, batch.id));
    expect(row).toMatchObject({ sentVia: null, sendRequestedAt: null });

    // Not paid from the file after all: cancel it and send a new batch.
    const payoutId = batch.payouts[0]?.id ?? "";
    expect(
      (await c.request(`/payouts/${payoutId}/cancel`, "POST")).status,
    ).toBe(204);
    const again = await newBatch(c);
    expect(await (await send(c, again.id)).json()).toEqual({ queued: 1 });
  });

  it("refuses to send a payout a refund made more than is owed", async () => {
    const c = await payoutCompany(t);
    const { sale, batch } = await connectedBatch(c);
    await refund(t, sale, 980n);

    const refused = await send(c, batch.id);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({
      error: "stale_payout",
      problems: [expect.stringContaining("more than they're owed now")],
    });
  });
});

describe("recording a payout PayPal accepted as not sent", () => {
  async function accepted(c: PayoutCompany, providerStatus: string) {
    const { batch } = await connectedBatch(c);
    expect((await send(c, batch.id)).status).toBe(200);
    const payoutId = batch.payouts[0]?.id ?? "";
    // PayPal took it and says why it's waiting, so the buttons show.
    await t.deps.db
      .update(payouts)
      .set({
        sentAt: new Date(),
        providerBatchId: "PB-1",
        providerStatus,
        providerError: "PayPal is holding this payment for review.",
      })
      .where(eq(payouts.id, payoutId));
    return () =>
      c.request(`/payouts/${payoutId}/settle-by-hand`, "POST", {
        outcome: "not_sent",
      });
  }

  it("is refused while PayPal holds it, since PayPal may still pay it", async () => {
    const c = await payoutCompany(t);
    const notSent = await accepted(c, "ONHOLD");
    const refused = await notSent();
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: "payout_may_be_sent" });
  });

  it("is allowed for one PayPal refused on the spot", async () => {
    const c = await payoutCompany(t);
    const notSent = await accepted(c, "REFUSED");
    expect((await notSent()).status).toBe(204);
  });
});

describe("a payout handed to PayPal with its answer lost", () => {
  it("can be recorded not sent once the retries have stopped", async () => {
    const c = await payoutCompany(t);
    const { batch } = await connectedBatch(c);
    expect((await send(c, batch.id)).status).toBe(200);
    const payoutId = batch.payouts[0]?.id ?? "";
    const notSent = () =>
      c.request(`/payouts/${payoutId}/settle-by-hand`, "POST", {
        outcome: "not_sent",
      });
    const handedOver = (daysAgo: number) =>
      t.deps.db
        .update(payouts)
        .set({
          providerStatus: "SUBMITTED",
          sendRequestedAt: new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000),
        })
        .where(eq(payouts.id, payoutId));

    // Connected well before, as a company sending for a while would be.
    await t.deps.db
      .update(payoutAccounts)
      .set({ connectedAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000) })
      .where(eq(payoutAccounts.workspaceId, c.workspaceId));
    // Still being retried: PayPal's answer will settle it.
    await handedOver(1);
    expect((await notSent()).status).toBe(409);
    // Retries stopped after three days: the company decides.
    await handedOver(4);
    expect((await notSent()).status).toBe(204);
  });
});
