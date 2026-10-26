import {
  createExecutionContext,
  createMessageBatch,
  createScheduledController,
  waitOnExecutionContext,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { createDb, queueJobs, queueScheduleRuns } from "@dop/db";
import { createJobQueue, jobs } from "@dop/queue";
import { and, eq, inArray } from "drizzle-orm";
import { expect, it } from "vitest";
import worker from "./cloudflare.ts";

// workerd supplies every binding wrangler.jsonc declares.
const bindings = env as unknown as Parameters<typeof worker.queue>[1];
// Left open, like the Worker's: workerd closes it with the test run.
const { db } = createDb(env.HYPERDRIVE.connectionString, { maxConnections: 2 });

const stateOf = async (id: string | null) =>
  (
    await db
      .select()
      .from(queueJobs)
      .where(eq(queueJobs.id, id ?? ""))
  )[0]?.state;

async function until(check: () => Promise<boolean>, ms = 10_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("timed out waiting");
}

async function runCron(at: string) {
  const context = createExecutionContext();
  await worker.scheduled(
    createScheduledController({ scheduledTime: new Date(at) }),
    bindings,
    context,
  );
  await waitOnExecutionContext(context);
}

it("runs the jobs that are due when a wake-up arrives", async () => {
  const id = await createJobQueue(db).send(jobs.pruneRateLimits.name, {});
  const context = createExecutionContext();
  const batch = createMessageBatch("dop-jobs", [
    { id: "1", timestamp: new Date(), attempts: 1, body: "jobs-due" },
  ]);
  await worker.queue(batch, bindings, context);
  await waitOnExecutionContext(context);
  expect(await stateOf(id)).toBe("completed");
});

it("queues scheduled jobs from cron, and its wake-up runs them", async () => {
  await env.STATE.delete("key-sync-idle");
  await runCron("2026-10-25T03:15:00Z");
  const fired = await db
    .select()
    .from(queueJobs)
    .where(
      inArray(queueJobs.name, [
        jobs.reconcileDue.name,
        jobs.stripeKeySyncDue.name,
      ]),
    );
  expect(fired.map((job) => job.name).sort()).toEqual([
    jobs.reconcileDue.name,
    jobs.stripeKeySyncDue.name,
  ]);
  // The wake-up reaches this Worker's own queue consumer.
  await until(async () => {
    const states = await Promise.all(fired.map((job) => stateOf(job.id)));
    return states.every((state) => state === "completed");
  });
  // No restricted-key connections: the minutely check rests a while.
  expect(await env.STATE.get("key-sync-idle")).toBe("1");
});

it("leaves the database alone in a minute with nothing to do", async () => {
  await env.STATE.put("key-sync-idle", "1");
  const minute = new Date("2026-10-25T03:16:00Z");
  await runCron(minute.toISOString());
  const claimed = await db
    .select()
    .from(queueScheduleRuns)
    .where(
      and(
        eq(queueScheduleRuns.minute, minute),
        eq(queueScheduleRuns.name, jobs.stripeKeySyncDue.name),
      ),
    );
  expect(claimed).toEqual([]);
});
