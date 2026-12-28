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

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const NOW = new Date();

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
    // Handed to PayPal, answer lost; then the refund came in.
    await db
      .update(payouts)
      .set({ providerStatus: SUBMITTED })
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
