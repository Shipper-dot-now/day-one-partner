import { randomBytes } from "node:crypto";
import { createIpHasher } from "@dop/core";
import { createDb, providerEvents } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import type { EmailTransport } from "@dop/email";
import { createLogger } from "@dop/logger";
import { providerClients } from "@dop/providers";
import { createJobQueue, createJobRunner, jobs, schedule } from "@dop/queue";
import { createStripeClient, createTokenCipher } from "@dop/stripe";
import { eq } from "drizzle-orm";
import {
  afterAll,
  beforeAll,
  beforeEach,
  expect,
  inject,
  it,
  vi,
} from "vitest";
import { KEY_SYNC_CRON, registerJobs } from "./jobs.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const boss = createJobQueue(db);
const runner = createJobRunner({
  db,
  logger: createLogger("worker", "silent"),
});
const sendEmail = vi.fn<EmailTransport["send"]>(() => Promise.resolve());

beforeAll(async () => {
  // Other files leave queued jobs behind; clear them before the workers start
  // or they're processed while the first test's reset truncates the tables.
  await resetDatabase(url);
  registerJobs(runner, {
    db,
    boss,
    logger: createLogger("worker", "silent"),
    cipher: createTokenCipher(randomBytes(32).toString("base64")),
    emailTransport: { send: sendEmail },
    hashIp: createIpHasher("test-secret"),
    stripeFor: () => Promise.reject(new Error("not used in this test")),
    webUrl: "http://localhost:3000",
    livemode: false,
    billing: null,
    automaticPayouts: false,
    managedPayouts: null,
    billingStripe: createStripeClient("sk_test_unused"),
    providerClients: providerClients(() =>
      Promise.reject(new Error("not used in this test")),
    ),
  });
});
beforeEach(async () => {
  sendEmail.mockClear();
  await resetDatabase(url);
});
afterAll(async () => {
  await runner.stop();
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
  const jobId = await boss.send(jobs.stripeEvent.name, { eventId: event?.id });

  // Wait for the job itself to finish too, so the next reset doesn't race it.
  await expect
    .poll(
      async () =>
        (await boss.findJobs(jobs.stripeEvent.name)).find(
          (job) => job.id === jobId,
        )?.state,
      { timeout: 10_000, interval: 100 },
    )
    .toBe("completed");
  const [processed] = await db
    .select()
    .from(providerEvents)
    .where(eq(providerEvents.id, event?.id ?? ""));
  expect(processed?.processedAt).toBeInstanceOf(Date);
});

it("delivers email alongside restricted-key sync jobs and their schedule", async () => {
  const emailId = await boss.send(jobs.email.name, {
    to: "ada@example.test",
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    template: {
      kind: "password-reset",
      name: "Ada",
      actionUrl: "https://example.test/reset",
    },
  });
  const syncId = await boss.send(jobs.stripeKeySync.name, {
    connectionId: crypto.randomUUID(),
  });
  await expect
    .poll(
      async () => {
        const emailJobs = await boss.findJobs(jobs.email.name);
        const syncJobs = await boss.findJobs(jobs.stripeKeySync.name);
        return [
          emailJobs.find((job) => job.id === emailId)?.state,
          syncJobs.find((job) => job.id === syncId)?.state,
        ];
      },
      { timeout: 10_000, interval: 100 },
    )
    .toEqual(["completed", "completed"]);
  expect(sendEmail).toHaveBeenCalledWith(
    expect.objectContaining({
      to: "ada@example.test",
      subject: "Reset your Day One Partner password",
    }),
  );
  expect(runner.schedules()).toContainEqual(
    schedule(jobs.stripeKeySyncDue.name, KEY_SYNC_CRON),
  );
});
