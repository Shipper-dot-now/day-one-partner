import { createIpHasher, money } from "@dop/core";
import { createDb, providerEvents, queueJobs, workspaceBilling } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { createJobQueue } from "@dop/queue";
import type { BillingConfig } from "@dop/stripe";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import { requeueStuckEvents } from "../stripe-events/stuck.ts";
import { seedProgram, storeEvent } from "../test/fixtures.ts";
import { sendBillingNotices } from "./notices.ts";
import { resumeHeldEvents } from "./resume.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
beforeEach(() => resetDatabase(url));
afterAll(() => close());

const logger = createLogger("worker", "silent");
const hashIp = createIpHasher("test-secret");
const boss = createJobQueue(db);
const fixedFee: BillingConfig = {
  priceId: "price_zero",
  plan: {
    model: "monthly_fee",
    freeUpTo: money(1_000_000n, "USD"),
    fee: money(4_900n, "USD"),
  },
  basis: "affiliate_revenue",
};
const DAY_MS = 24 * 60 * 60 * 1000;
// From now: emails queued for a past moment have already expired.
const since = new Date();
const day = (n: number) => new Date(since.getTime() + n * DAY_MS + 3_600_000);

describe("held sales", () => {
  it("are held while tracking is paused, and credited once it pays", async () => {
    const seeded = await seedProgram(db);
    let paused = true;
    const isPaused = async () => paused;
    const process = (eventId: string) =>
      processStripeEvent({ db, logger, hashIp, paused: isPaused }, eventId);
    const event = await storeEvent(db, {
      type: "customer.created",
      object: { id: "cus_1", object: "customer", metadata: {} },
    });

    expect(await process(event.id)).toBe("held");
    const [held] = await db.select().from(providerEvents);
    expect(held).toMatchObject({ processedAt: null, lastError: null });
    expect(held?.heldAt).toBeInstanceOf(Date);

    // Waiting on the company, not stuck: no alarm, no retries.
    await db
      .update(providerEvents)
      .set({ receivedAt: new Date(Date.now() - 2 * DAY_MS) })
      .where(eq(providerEvents.id, event.id));
    expect(await requeueStuckEvents({ db, boss, logger }, new Date())).toEqual({
      requeued: 0,
    });

    paused = false;
    const collectFees = vi.fn(async () => undefined);
    const resumed = await resumeHeldEvents(
      { db, logger, paused: isPaused, process, collectFees },
      { now: new Date(), workspaceId: seeded.workspaceId },
    );
    expect(resumed).toEqual({ resumed: 1 });
    const [credited] = await db.select().from(providerEvents);
    expect(credited?.processedAt).toBeInstanceOf(Date);
    expect(collectFees).toHaveBeenCalledWith(
      seeded.workspaceId,
      expect.stringMatching(/^\d{4}-\d{2}$/),
    );
  });

  it("never holds the event that disconnects the account", async () => {
    await seedProgram(db);
    const event = await storeEvent(db, {
      type: "account.application.deauthorized",
      object: { id: "ca_1", object: "application" },
    });
    const outcome = await processStripeEvent(
      { db, logger, hashIp, paused: async () => true },
      event.id,
    );
    expect(outcome).not.toBe("held");
  });
});

describe("billing notices", () => {
  const emails = async () =>
    (await db.select().from(queueJobs))
      .filter((job) => job.name === "email")
      .map((job) => (job.data as { template: { notice: string } }).template);

  it("email the owner at each step, once, and when it's over", async () => {
    const seeded = await seedProgram(db);
    await db.insert(workspaceBilling).values({
      workspaceId: seeded.workspaceId,
      livemode: false,
      stripeCustomerId: "cus_ours",
      stripeSubscriptionId: "sub_1",
      subscriptionStatus: "past_due",
      problemSince: since,
    });
    const deps = {
      db,
      boss,
      webUrl: "https://app.test",
      livemode: false,
      billing: fixedFee,
    };

    expect(await sendBillingNotices(deps, day(0))).toEqual({ sent: 1 });
    expect(await sendBillingNotices(deps, day(0))).toEqual({ sent: 0 });
    expect(await emails()).toMatchObject([
      {
        kind: "billing",
        notice: "failed",
        problem: "payment_failed",
        locksOn: expect.stringMatching(/^\d{1,2} [A-Z][a-z]+ \d{4}$/),
        actionUrl: `https://app.test/workspaces/${seeded.workspaceId}/settings/billing`,
      },
    ]);

    // Down for days: the owner hears where things stand, once.
    await sendBillingNotices(deps, day(8));
    expect((await emails()).map(({ notice }) => notice)).toEqual([
      "failed",
      "locked",
    ]);

    await db
      .update(workspaceBilling)
      .set({ subscriptionStatus: "active", problemSince: null })
      .where(eq(workspaceBilling.workspaceId, seeded.workspaceId));
    await sendBillingNotices(deps, day(9));
    await sendBillingNotices(deps, day(10));
    expect((await emails()).map(({ notice }) => notice)).toEqual([
      "failed",
      "locked",
      "resolved",
    ]);
  });
});
