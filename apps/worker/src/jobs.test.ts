import { randomBytes } from "node:crypto";
import { createIpHasher } from "@dop/core";
import { createDb, providerEvents } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { createBoss, declareQueues, jobs, type PgBoss } from "@dop/queue";
import { createTokenCipher } from "@dop/stripe";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, inject, it } from "vitest";
import { registerJobs } from "./jobs.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
let boss: PgBoss;

beforeAll(async () => {
  boss = createBoss(url, "worker");
  await boss.start();
  await declareQueues(boss);
  await registerJobs(boss, {
    db,
    boss,
    logger: createLogger("worker", "silent"),
    cipher: createTokenCipher(randomBytes(32).toString("base64")),
    hashIp: createIpHasher("test-secret"),
    stripeFor: () => Promise.reject(new Error("not used in this test")),
  });
});
beforeEach(() => resetDatabase(url));
afterAll(async () => {
  await boss.stop({ graceful: false, close: true });
  await close();
});

it("processes a queued Stripe event end to end", async () => {
  const [event] = await db
    .insert(providerEvents)
    .values({
      provider: "stripe",
      providerEventId: "evt_e2e",
      livemode: false,
      type: "invoice.paid",
      payload: {},
    })
    .returning();
  await boss.send(jobs.stripeEvent.name, { eventId: event?.id });

  await expect
    .poll(
      async () =>
        (
          await db
            .select()
            .from(providerEvents)
            .where(eq(providerEvents.id, event?.id ?? ""))
        )[0]?.processedAt,
      { timeout: 10_000, interval: 100 },
    )
    .toBeInstanceOf(Date);
});
