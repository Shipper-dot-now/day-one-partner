import {
  companyPayoutDetails,
  createDb,
  importPayoutDetails,
  payoutBatches,
  payoutSchedules,
  payouts,
  queueJobs,
} from "@dop/db";
import {
  resetDatabase,
  seedPayoutDetails,
  seedWorkspace,
} from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { addEntry } from "../commissions/ledger.ts";
import { fakePayPal, payoutDeps, seedSending } from "../test/payout-harness.ts";
import { runPayoutSchedules } from "./schedule.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const NOW = new Date("2026-11-12T10:00:00Z");

beforeEach(() => resetDatabase(url));
afterAll(() => close());

describe("automatic payouts each month", () => {
  async function owedWithSchedule(dayOfMonth: number) {
    const paypal = fakePayPal();
    const deps = payoutDeps(db, paypal);
    const seeded = await seedSending(db);
    // Start clean: the seeded batch is paid out of the way.
    await db.delete(payouts).where(eq(payouts.workspaceId, seeded.workspaceId));
    await db
      .delete(payoutBatches)
      .where(eq(payoutBatches.workspaceId, seeded.workspaceId));
    await addEntry(db, {
      workspaceId: seeded.workspaceId,
      livemode: false,
      affiliateId: seeded.affiliate.id,
      commissionId: null,
      kind: "opening_balance",
      amount: 2_500n,
      currency: "USD",
      idempotencyKey: "opening:ada",
      providerEventId: null,
    });
    await seedPayoutDetails(db, seeded);
    await db.insert(payoutSchedules).values({
      workspaceId: seeded.workspaceId,
      livemode: false,
      dayOfMonth,
    });
    return { ...seeded, deps };
  }

  it("on its day, batches everyone ready and queues the PayPal send, once a month", async () => {
    const { deps, workspaceId } = await owedWithSchedule(12);
    expect(await runPayoutSchedules(deps, NOW)).toEqual({ ran: 1 });
    expect(await runPayoutSchedules(deps, NOW)).toEqual({ ran: 0 });
    const queued = await db
      .select()
      .from(payouts)
      .where(eq(payouts.workspaceId, workspaceId));
    expect(queued).toMatchObject([
      // The 25.00 opening balance plus the seeded 9.80 owed.
      { amount: 3_480n, status: "pending", sentVia: "paypal" },
    ]);
    const sends = await db
      .select()
      .from(queueJobs)
      .where(eq(queueJobs.name, "payout-send"));
    expect(sends).toHaveLength(1);
  });

  it("never sends to details another company imported", async () => {
    const { deps, workspaceId, userId } = await owedWithSchedule(12);
    await db
      .delete(companyPayoutDetails)
      .where(eq(companyPayoutDetails.userId, userId));
    const attacker = await seedWorkspace(db);
    await importPayoutDetails(db, {
      workspaceId: attacker.workspaceId,
      userId,
      method: "paypal",
      email: "attacker@evil.example",
      accountName: "Ada",
    });
    await runPayoutSchedules(deps, NOW);
    expect(
      await db
        .select()
        .from(payouts)
        .where(eq(payouts.workspaceId, workspaceId)),
    ).toEqual([]);
    expect(
      await db
        .select()
        .from(queueJobs)
        .where(eq(queueJobs.name, "payout-send")),
    ).toEqual([]);
  });

  it("waits for its day", async () => {
    const { deps } = await owedWithSchedule(20);
    expect(await runPayoutSchedules(deps, NOW)).toEqual({ ran: 0 });
  });
});
