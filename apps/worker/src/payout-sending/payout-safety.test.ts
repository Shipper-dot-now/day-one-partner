import { createDb, payoutAccounts, payouts } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { requestPayoutSend, SUBMITTED } from "@dop/payouts";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { addBea } from "../test/fixtures.ts";
import {
  fakePayPal,
  owe,
  payoutDeps,
  payoutRow,
  seedSending,
} from "../test/payout-harness.ts";
import { sendPayoutBatch } from "./send.ts";
import { syncSentPayouts } from "./sync.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const NOW = new Date();
const hoursAgo = (hours: number) =>
  new Date(NOW.getTime() - hours * 60 * 60 * 1000);

beforeEach(() => resetDatabase(url));
afterAll(() => close());

describe("never paying for a sale refunded after the batch was made", () => {
  it("hands a payout back instead of sending it once it's more than is owed", async () => {
    const paypal = fakePayPal();
    const { batch, payout, workspaceId, affiliate } = await seedSending(db);
    // The sale is refunded after the batch was made.
    await owe(db, { workspaceId, affiliateId: affiliate.id, amount: -980n });

    await sendPayoutBatch(
      payoutDeps(db, paypal),
      { batchId: batch.id, provider: "paypal" },
      NOW,
    );
    expect(paypal.created).toEqual([]);
    expect(await payoutRow(db, payout.id)).toMatchObject({
      status: "pending",
      sentVia: null,
      sendRequestedAt: null,
      providerStatus: null,
      providerError: expect.stringContaining("more than they're owed now"),
    });
  });

  it("sends one still within what's owed after a partial refund", async () => {
    const paypal = fakePayPal();
    const { batch, workspaceId, affiliate } = await seedSending(db);
    // Something else is owed too, so a smaller refund still covers it.
    await owe(db, { workspaceId, affiliateId: affiliate.id, amount: 500n });
    await owe(db, { workspaceId, affiliateId: affiliate.id, amount: -400n });

    await sendPayoutBatch(
      payoutDeps(db, paypal),
      { batchId: batch.id, provider: "paypal" },
      NOW,
    );
    expect(paypal.created).toHaveLength(1);
  });

  it("still retries one PayPal may already have, under its old key", async () => {
    const paypal = fakePayPal();
    const { batch, payout, workspaceId, affiliate } = await seedSending(db);
    // Handed to PayPal an hour ago, answer lost; then the refund came in.
    await db
      .update(payouts)
      .set({ providerStatus: SUBMITTED, sendRequestedAt: hoursAgo(1) })
      .where(eq(payouts.id, payout.id));
    await owe(db, { workspaceId, affiliateId: affiliate.id, amount: -980n });

    await sendPayoutBatch(
      payoutDeps(db, paypal),
      { batchId: batch.id, provider: "paypal" },
      NOW,
    );
    // Same key as the first try, so PayPal gives back what it made then.
    expect(paypal.created).toHaveLength(1);
    expect(await payoutRow(db, payout.id)).toMatchObject({
      providerBatchId: "PB-1",
    });
  });

  it("refuses a send request while a payout is more than is owed", async () => {
    const { batch, payout, workspaceId, affiliate } = await seedSending(db);
    await db
      .update(payouts)
      .set({ sentVia: null, sendRequestedAt: null })
      .where(eq(payouts.id, payout.id));
    await owe(db, { workspaceId, affiliateId: affiliate.id, amount: -100n });

    const deps = payoutDeps(db, fakePayPal());
    const result = await db.transaction((tx) =>
      requestPayoutSend(tx, {
        workspaceId,
        livemode: false,
        batchId: batch.id,
        provider: "paypal",
        boss: deps.boss,
        now: NOW,
        maxPerSend: 15_000,
      }),
    );
    expect(result).toEqual({
      ok: false,
      reason: "stale_payout",
      problems: [expect.stringContaining("ada@pay.test")],
    });
    expect(await payoutRow(db, payout.id)).toMatchObject({
      sentVia: null,
      sendRequestedAt: null,
    });
  });
});

describe("a refused send hands back only its own payouts", () => {
  it("keeps one PayPal may have from the old app while another send is refused", async () => {
    const paypal = fakePayPal();
    paypal.create = { status: 422, body: { name: "INSUFFICIENT_FUNDS" } };
    const seeded = await seedSending(db);
    const { batch, payout: held, workspaceId } = seeded;
    // Ada's was handed to the old app, then PayPal was connected again.
    await db
      .update(payouts)
      .set({ providerStatus: SUBMITTED })
      .where(eq(payouts.id, held.id));
    await db
      .update(payoutAccounts)
      .set({ connectedAt: new Date("2026-11-15T00:00:00Z") })
      .where(eq(payoutAccounts.workspaceId, workspaceId));
    // Bea's is asked for afterwards, under its own key.
    const bea = await addBea(db, seeded);
    await owe(db, { workspaceId, affiliateId: bea.id, amount: 500n });
    const [fresh] = await db
      .insert(payouts)
      .values({
        workspaceId,
        batchId: batch.id,
        affiliateId: bea.id,
        livemode: false,
        amount: 500n,
        currency: "USD",
        method: "paypal",
        recipientEmail: "bea@pay.test",
        recipientName: "Bea",
        sentVia: "paypal",
        sendRequestedAt: new Date("2026-11-20T09:00:00Z"),
      })
      .returning();
    if (!fresh) throw new Error("no payout");

    await sendPayoutBatch(
      payoutDeps(db, paypal),
      { batchId: batch.id, provider: "paypal" },
      NOW,
    );
    // Only Bea's went to PayPal, and only Bea's comes back to pay by hand.
    expect(paypal.created).toHaveLength(1);
    expect(await payoutRow(db, fresh.id)).toMatchObject({
      sentVia: null,
      providerError: expect.stringContaining("balance doesn't cover"),
    });
    expect(await payoutRow(db, held.id)).toMatchObject({
      sentVia: "paypal",
      providerStatus: SUBMITTED,
    });
  });
});

describe("retrying a send PayPal may have", () => {
  async function handedOver(at: Date) {
    const seeded = await seedSending(db);
    await db
      .update(payouts)
      .set({ providerStatus: SUBMITTED, sendRequestedAt: at })
      .where(eq(payouts.id, seeded.payout.id));
    return seeded;
  }

  it("stops after three days, while PayPal still knows the key, and asks the company", async () => {
    const paypal = fakePayPal();
    const { batch, payout } = await handedOver(hoursAgo(4 * 24));
    const deps = payoutDeps(db, paypal);

    expect((await syncSentPayouts(deps, NOW)).requeued).toBe(0);
    await sendPayoutBatch(deps, { batchId: batch.id, provider: "paypal" }, NOW);
    expect(paypal.created).toEqual([]);
    expect(await payoutRow(db, payout.id)).toMatchObject({
      sentVia: "paypal",
      providerStatus: SUBMITTED,
      providerError: expect.stringContaining("stopped sending them"),
    });
  });

  it("keeps retrying within the three days", async () => {
    const paypal = fakePayPal();
    const { batch } = await handedOver(hoursAgo(2 * 24));
    const deps = payoutDeps(db, paypal);
    expect((await syncSentPayouts(deps, NOW)).requeued).toBe(1);
    await sendPayoutBatch(deps, { batchId: batch.id, provider: "paypal" }, NOW);
    expect(paypal.created).toHaveLength(1);
  });
});

describe("PayPal not allowing Payouts", () => {
  it("hands the batch back with why, and keeps PayPal connected", async () => {
    const paypal = fakePayPal();
    paypal.create = { status: 403, body: { name: "AUTHORIZATION_ERROR" } };
    const { batch, payout, workspaceId } = await seedSending(db);
    await sendPayoutBatch(
      payoutDeps(db, paypal),
      { batchId: batch.id, provider: "paypal" },
      NOW,
    );
    expect(await payoutRow(db, payout.id)).toMatchObject({
      sentVia: null,
      providerError: expect.stringContaining("hasn't enabled Payouts"),
    });
    const [account] = await db
      .select()
      .from(payoutAccounts)
      .where(eq(payoutAccounts.workspaceId, workspaceId));
    expect(account?.status).toBe("active");
  });
});

describe("each payout's key to PayPal", () => {
  it("is fixed when sending is asked for, so one coming back moves no other", async () => {
    const paypal = fakePayPal();
    const seeded = await seedSending(db);
    const { batch, payout: ada, workspaceId } = seeded;
    const bea = await addBea(db, seeded);
    await owe(db, { workspaceId, affiliateId: bea.id, amount: 500n });
    await db.insert(payouts).values({
      workspaceId,
      batchId: batch.id,
      affiliateId: bea.id,
      livemode: false,
      amount: 500n,
      currency: "USD",
      method: "paypal",
      recipientEmail: "bea@pay.test",
      recipientName: "Bea",
    });
    await db
      .update(payouts)
      .set({ sentVia: null, sendRequestedAt: null })
      .where(eq(payouts.id, ada.id));
    const deps = payoutDeps(db, paypal);
    // One payout per send to PayPal, as if each were 15,000.
    await db.transaction((tx) =>
      requestPayoutSend(tx, {
        workspaceId,
        livemode: false,
        batchId: batch.id,
        provider: "paypal",
        boss: deps.boss,
        now: NOW,
        maxPerSend: 1,
      }),
    );
    const rows = await db
      .select()
      .from(payouts)
      .where(eq(payouts.batchId, batch.id));
    const keys = rows.map((row) => row.sendKey).sort();
    const base = `${batch.id}-${NOW.getTime()}`;
    expect(keys).toEqual([base, `${base}-1`]);
    const beaKey = rows.find((row) => row.affiliateId === bea.id)?.sendKey;

    // The first comes back to pay by hand; the other keeps its key.
    const first = rows.find((row) => row.sendKey === base);
    await db
      .update(payouts)
      .set({ sentVia: null, sendRequestedAt: null, sendKey: null })
      .where(eq(payouts.id, first?.id ?? ""));
    await sendPayoutBatch(deps, { batchId: batch.id, provider: "paypal" }, NOW);
    expect(paypal.created).toMatchObject([
      { sender_batch_header: { sender_batch_id: beaKey } },
    ]);
  });
});
