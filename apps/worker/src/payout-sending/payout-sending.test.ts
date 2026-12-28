import {
  createDb,
  ledgerEntries,
  payoutAccounts,
  payouts,
  queueJobs,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import {
  fakePayPal,
  payoutDeps,
  payoutRow,
  seedSending,
} from "../test/payout-harness.ts";
import { handBackBatch, sendPayoutBatch } from "./send.ts";
import { syncSentPayouts } from "./sync.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
// The real time: emails queued "now" expire a few days later, so a fixed
// date would start failing once it was that far in the past.
const NOW = new Date();

beforeEach(() => resetDatabase(url));
afterAll(() => close());

describe("sending a batch through PayPal", () => {
  it("sends once under one key, and a retry finds the same batch", async () => {
    const paypal = fakePayPal();
    const deps = payoutDeps(db, paypal);
    const { batch, payout } = await seedSending(db);

    expect(
      await sendPayoutBatch(
        deps,
        { batchId: batch.id, provider: "paypal" },
        NOW,
      ),
    ).toBe("sent");
    expect(await payoutRow(db, payout.id)).toMatchObject({
      status: "pending",
      sentAt: NOW,
      providerBatchId: "PB-1",
      providerStatus: "PENDING",
    });
    // Nothing left unsent, so a repeated job sends nothing.
    expect(
      await sendPayoutBatch(
        deps,
        { batchId: batch.id, provider: "paypal" },
        NOW,
      ),
    ).toBe("nothing");
    expect(paypal.created).toHaveLength(1);
    expect(paypal.created[0]).toMatchObject({
      sender_batch_header: {
        sender_batch_id: `${batch.id}-${Date.parse("2026-11-01T09:00:00Z")}`,
      },
      items: [
        {
          receiver: "ada@pay.test",
          amount: { value: "9.80", currency: "USD" },
          sender_item_id: payout.id,
        },
      ],
    });
  });

  it("never sends a payout settled by hand after the batch was read", async () => {
    const paypal = fakePayPal();
    const { batch, payout } = await seedSending(db);
    // The owner records it as not sent while the job is signing in.
    paypal.onToken = async () => {
      await db
        .update(payouts)
        .set({ status: "cancelled", cancelledAt: NOW })
        .where(eq(payouts.id, payout.id));
    };
    await sendPayoutBatch(
      payoutDeps(db, paypal),
      { batchId: batch.id, provider: "paypal" },
      NOW,
    );
    expect(paypal.created).toEqual([]);
    expect(await payoutRow(db, payout.id)).toMatchObject({
      status: "cancelled",
      providerStatus: null,
      sentAt: null,
    });
  });

  it("hands the payouts back to pay by hand when PayPal refuses the batch", async () => {
    const paypal = fakePayPal();
    paypal.create = { status: 422, body: { name: "INSUFFICIENT_FUNDS" } };
    const { batch, payout } = await seedSending(db);
    expect(
      await sendPayoutBatch(
        payoutDeps(db, paypal),
        { batchId: batch.id, provider: "paypal" },
        NOW,
      ),
    ).toBe("released");
    expect(await payoutRow(db, payout.id)).toMatchObject({
      status: "pending",
      sentVia: null,
      sendRequestedAt: null,
      providerError: expect.stringContaining("balance doesn't cover"),
    });
  });

  it("keeps payouts sending after an unclear refusal, since PayPal may have made the batch", async () => {
    const paypal = fakePayPal();
    paypal.create = { status: 400, body: { name: "USER_BUSINESS_ERROR" } };
    const { batch, payout } = await seedSending(db);
    await expect(
      sendPayoutBatch(
        payoutDeps(db, paypal),
        { batchId: batch.id, provider: "paypal" },
        NOW,
      ),
    ).rejects.toThrow();
    expect(await payoutRow(db, payout.id)).toMatchObject({
      sentVia: "paypal",
      providerStatus: "SUBMITTED",
      providerError: expect.stringContaining("we keep trying"),
    });
  });

  it("queues a send again when it's still not through an hour on", async () => {
    const paypal = fakePayPal();
    const { batch } = await seedSending(db);
    // Asked for on Nov 1 and never sent (its job ran out of tries).
    const result = await syncSentPayouts(payoutDeps(db, paypal), NOW);
    await syncSentPayouts(payoutDeps(db, paypal), NOW);
    expect(result.requeued).toBe(1);
    const sends = await db
      .select()
      .from(queueJobs)
      .where(eq(queueJobs.name, "payout-send"));
    expect(sends.map((job) => job.data)).toEqual([
      { batchId: batch.id, provider: "paypal" },
    ]);
  });

  it("ends the account when PayPal refuses its credentials", async () => {
    const paypal = fakePayPal();
    paypal.refuseToken = true;
    const { batch, payout } = await seedSending(db);
    await sendPayoutBatch(
      payoutDeps(db, paypal),
      { batchId: batch.id, provider: "paypal" },
      NOW,
    );
    const [account] = await db.select().from(payoutAccounts);
    expect(account).toMatchObject({
      status: "revoked",
      revocationReason: "credentials_rejected",
      credentialsCiphertext: null,
    });
    expect((await payoutRow(db, payout.id)).sentVia).toBeNull();
  });
});

describe("while automatic payouts are off", () => {
  it("gives a batch waiting to be sent back to pay by hand, sending nothing", async () => {
    const paypal = fakePayPal();
    const deps = payoutDeps(db, paypal);
    const { batch, payout } = await seedSending(db);
    const input = { batchId: batch.id, provider: "paypal" as const };
    expect(await handBackBatch(deps, input)).toBe("released");
    expect(await payoutRow(db, payout.id)).toMatchObject({
      status: "pending",
      sentVia: null,
      sentAt: null,
    });
    expect(await handBackBatch(deps, input)).toBe("nothing");
    expect(paypal.created).toEqual([]);
  });
});

describe("payouts that may already be with PayPal", () => {
  it("stay sending when PayPal's answer was lost and the credentials then stop working", async () => {
    const paypal = fakePayPal();
    const deps = payoutDeps(db, paypal);
    const { batch, payout } = await seedSending(db);
    // Asked for an hour ago, so it's still within its retries.
    await db
      .update(payouts)
      .set({ sendRequestedAt: new Date(NOW.getTime() - 60 * 60 * 1000) })
      .where(eq(payouts.id, payout.id));
    // PayPal may have made the batch; the answer never arrived.
    paypal.create = { status: 503, body: {} };
    await expect(
      sendPayoutBatch(deps, { batchId: batch.id, provider: "paypal" }, NOW),
    ).rejects.toThrow();
    paypal.refuseToken = true;
    expect(
      await sendPayoutBatch(
        deps,
        { batchId: batch.id, provider: "paypal" },
        NOW,
      ),
    ).toBe("released");
    // Never back in a file: it finishes, under the same key, on reconnecting.
    expect(await payoutRow(db, payout.id)).toMatchObject({
      sentVia: "paypal",
      providerStatus: "SUBMITTED",
      providerError: expect.stringContaining("stopped accepting"),
    });
  });
});

describe("a PayPal app connected again after submitting", () => {
  it("holds what may have gone from the old app, for the company to check", async () => {
    const paypal = fakePayPal();
    const { batch, payout } = await seedSending(db);
    await db
      .update(payouts)
      .set({ providerStatus: "SUBMITTED" })
      .where(eq(payouts.id, payout.id));
    await db
      .update(payoutAccounts)
      .set({ connectedAt: new Date("2026-11-05T00:00:00Z") })
      .where(eq(payoutAccounts.workspaceId, payout.workspaceId));
    expect(
      await sendPayoutBatch(
        payoutDeps(db, paypal),
        { batchId: batch.id, provider: "paypal" },
        NOW,
      ),
    ).toBe("nothing");
    expect(paypal.created).toEqual([]);
    expect(await payoutRow(db, payout.id)).toMatchObject({
      sentVia: "paypal",
      providerError: expect.stringContaining("connected again"),
    });
  });
});

describe("settling what PayPal did", () => {
  async function sent() {
    const paypal = fakePayPal();
    const deps = payoutDeps(db, paypal);
    const seeded = await seedSending(db);
    await sendPayoutBatch(
      deps,
      { batchId: seeded.batch.id, provider: "paypal" },
      NOW,
    );
    return { ...seeded, paypal, deps };
  }

  const payoutEntries = (payoutId: string) =>
    db
      .select({ kind: ledgerEntries.kind, amount: ledgerEntries.amount })
      .from(ledgerEntries)
      .where(eq(ledgerEntries.payoutId, payoutId))
      .orderBy(ledgerEntries.createdAt);

  it("records a sent payment as paid, once, and emails the promoter", async () => {
    const { paypal, deps, payout } = await sent();
    paypal.items[payout.id] = "PENDING";
    await syncSentPayouts(deps, NOW);
    expect((await payoutRow(db, payout.id)).status).toBe("pending");

    paypal.items[payout.id] = "SUCCESS";
    await syncSentPayouts(deps, NOW);
    await syncSentPayouts(deps, NOW);
    expect(await payoutRow(db, payout.id)).toMatchObject({
      status: "paid",
      paidByUserId: null,
      providerStatus: "SUCCESS",
      providerItemId: `ITEM-${payout.id}`,
    });
    expect(await payoutEntries(payout.id)).toEqual([
      { kind: "payout", amount: -980n },
    ]);
    const emails = await db
      .select()
      .from(queueJobs)
      .where(eq(queueJobs.name, "email"));
    expect(emails).toHaveLength(1);
  });

  it("cancels a payment PayPal failed, so the money is payable again", async () => {
    const { paypal, deps, payout } = await sent();
    paypal.items[payout.id] = "FAILED";
    await syncSentPayouts(deps, NOW);
    expect(await payoutRow(db, payout.id)).toMatchObject({
      status: "cancelled",
      providerError: "PayPal didn't send it.",
    });
    expect(await payoutEntries(payout.id)).toEqual([]);
  });

  it("owes an unclaimed payment again once PayPal returns it", async () => {
    const { paypal, deps, payout } = await sent();
    paypal.items[payout.id] = "UNCLAIMED";
    await syncSentPayouts(deps, NOW);
    expect((await payoutRow(db, payout.id)).status).toBe("paid");

    paypal.items[payout.id] = "RETURNED";
    await syncSentPayouts(deps, NOW);
    expect((await payoutRow(db, payout.id)).status).toBe("returned");
    expect(await payoutEntries(payout.id)).toEqual([
      { kind: "payout", amount: -980n },
      { kind: "payout_returned", amount: 980n },
    ]);
  });
});
