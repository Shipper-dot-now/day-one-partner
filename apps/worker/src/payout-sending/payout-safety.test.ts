import { createDb, payouts } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { requestPayoutSend, SUBMITTED } from "@dop/payouts";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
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
