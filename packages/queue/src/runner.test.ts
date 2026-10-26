import { createDb, queueJobs } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import { createJobQueue, createJobRunner } from "./index.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 6 });
const queue = createJobQueue(db);
const logger = createLogger("queue-test", "silent");
beforeEach(() => resetDatabase(url));
afterAll(() => close());

const fast = { pollingIntervalSeconds: 0.05 };

async function until(check: () => Promise<boolean>, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("timed out waiting");
}

const stateOf = async (id: string) =>
  (await db.select().from(queueJobs).where(eq(queueJobs.id, id)))[0]?.state;

it("runs queued jobs and records them done", async () => {
  const runner = createJobRunner({ db, logger });
  const seen: unknown[] = [];
  runner.work("stripe-event", fast, ([job]) => {
    seen.push(job?.data);
    return Promise.resolve();
  });
  const eventId = crypto.randomUUID();
  const id = await queue.send("stripe-event", { eventId });
  try {
    await until(async () => (await stateOf(id ?? "")) === "completed");
  } finally {
    await runner.stop();
  }
  expect(seen).toEqual([{ eventId }]);
});

it("hands a failing job's error to the next try, with its attempt number", async () => {
  const runner = createJobRunner({ db, logger });
  const attempts: number[] = [];
  runner.work("usage-recount", fast, ([job]) => {
    attempts.push(job?.retryCount ?? -1);
    return Promise.reject(new Error("not yet"));
  });
  const id = await queue.send(
    "usage-recount",
    { workspaceId: "ws_1" },
    { singletonKey: "ws_1" },
  );
  try {
    await until(async () => attempts.length === 1);
    await until(async () => (await stateOf(id ?? "")) === "created");
  } finally {
    await runner.stop();
  }
  const [row] = await db.select().from(queueJobs);
  expect(row).toMatchObject({ retryCount: 1, lastError: "not yet" });
  // usage-recount waits a minute before its retry.
  expect(row?.startAfter.getTime()).toBeGreaterThan(Date.now() + 50_000);
});

it("stops taking work, and lets runs in flight finish", async () => {
  const runner = createJobRunner({ db, logger });
  let finished = false;
  runner.work("stripe-event", fast, async () => {
    await new Promise((resolve) => setTimeout(resolve, 200));
    finished = true;
  });
  const id = await queue.send("stripe-event", { eventId: crypto.randomUUID() });
  await until(async () => (await stateOf(id ?? "")) === "active");
  await runner.stop();
  expect(finished).toBe(true);
  expect(await stateOf(id ?? "")).toBe("completed");
});
