import { createDb, queueJobs } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { eq, sql } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  inject,
  it,
  vi,
} from "vitest";
import {
  createJobDispatcher,
  createJobQueue,
  createWakeups,
  schedule,
} from "./index.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 6 });
const logger = createLogger("queue-test", "silent");
beforeEach(() => resetDatabase(url));
afterAll(() => close());

const stateOf = async (id: string | null) =>
  (
    await db
      .select()
      .from(queueJobs)
      .where(eq(queueJobs.id, id ?? ""))
  )[0]?.state;
const soon = () => Date.now() + 10_000;

function setup() {
  const woken: number[] = [];
  const dispatcher = createJobDispatcher({
    db,
    logger,
    wake: (delay) => woken.push(delay),
  });
  return { dispatcher, woken, queue: createJobQueue(db) };
}

describe("drain", () => {
  it("runs every due job, including ones queued while it runs", async () => {
    const { dispatcher, woken, queue } = setup();
    const ran: string[] = [];
    dispatcher.work("reconcile-due", {}, async () => {
      ran.push("reconcile-due");
      await queue.send("stripe-event", { eventId: crypto.randomUUID() });
    });
    dispatcher.work("stripe-event", { localConcurrency: 5 }, (batch) => {
      ran.push(...batch.map((job) => job.name));
      return Promise.resolve();
    });
    const first = await queue.send("reconcile-due", {});
    expect(await dispatcher.drain(soon())).toEqual({ ran: 2, done: true });
    expect(ran).toEqual(["reconcile-due", "stripe-event"]);
    expect(await stateOf(first)).toBe("completed");
    expect(woken).toEqual([]);
  });

  it("asks to be woken when a failed job's retry is due", async () => {
    const { dispatcher, woken, queue } = setup();
    dispatcher.work("stripe-event", {}, () =>
      Promise.reject(new Error("provider down")),
    );
    const id = await queue.send("stripe-event", {
      eventId: crypto.randomUUID(),
    });
    expect(await dispatcher.drain(soon())).toEqual({ ran: 1, done: true });
    expect(await stateOf(id)).toBe("created");
    // stripe-event retries after 1 second at first.
    expect(woken).toEqual([1]);
  });

  it("stops at its deadline and asks to be woken for the rest", async () => {
    const { dispatcher, woken, queue } = setup();
    dispatcher.work("reconcile-due", {}, () => Promise.resolve());
    const id = await queue.send("reconcile-due", {});
    expect(await dispatcher.drain(Date.now() - 1)).toEqual({
      ran: 0,
      done: false,
    });
    expect(await stateOf(id)).toBe("created");
    expect(woken).toEqual([0]);
  });

  it("leaves jobs that aren't due yet", async () => {
    const { dispatcher, queue } = setup();
    dispatcher.work("reconcile-due", {}, () => Promise.resolve());
    const id = await queue.send("reconcile-due", {}, { startAfter: 60 });
    expect(await dispatcher.drain(soon())).toEqual({ ran: 0, done: true });
    expect(await stateOf(id)).toBe("created");
  });
});

it("fires due schedules and asks to be woken for them", async () => {
  const { dispatcher, woken } = setup();
  dispatcher.schedule(schedule("reconcile-due", "15 3 * * *"));
  expect(await dispatcher.fire(new Date("2026-10-25T03:15:20Z"))).toEqual([
    "reconcile-due",
  ]);
  expect(await dispatcher.fire(new Date("2026-10-25T03:16:00Z"))).toEqual([]);
  expect(woken).toEqual([0]);
});

it("tells the host about each job queued, with when it may start", async () => {
  const delays: number[] = [];
  const queue = createJobQueue(db, { onQueued: (delay) => delays.push(delay) });
  await queue.send("stripe-event", { eventId: crypto.randomUUID() });
  await queue.send("reconcile-due", {}, { startAfter: 300 });
  // A duplicate the policy refuses isn't news.
  await queue.send("reconcile-due", {});
  expect(delays).toEqual([0, 300]);
});

describe("wakeups", () => {
  it("collects one invocation's distinct delays, within a message's reach", async () => {
    const wakeups = createWakeups();
    wakeups.wake(5);
    const { result, delays } = await wakeups.collect(() => {
      wakeups.wake(0);
      wakeups.wake(0.2);
      wakeups.wake(30);
      wakeups.wake(2 * 24 * 60 * 60);
      return Promise.resolve("done");
    });
    expect(result).toBe("done");
    expect(delays.sort((a, b) => a - b)).toEqual([0, 1, 30]);
  });
});

describe("a stopped run", () => {
  afterEach(() => vi.useRealTimers());

  it("is retried, not taken as done, when its handler returns quietly", async () => {
    // Open the pool's connections first: the faked clock below would time
    // out any connection opened while it runs.
    await Promise.all(
      Array.from({ length: 6 }, () => db.execute(sql`select pg_sleep(0.05)`)),
    );
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
    });
    const { dispatcher, queue } = setup();
    const started = Promise.withResolvers<void>();
    // Like an import step: once stopped, it returns without finishing.
    dispatcher.work("migration-connector", {}, async ([job]) => {
      const signal = job?.signal;
      started.resolve();
      await new Promise<void>((resolve) =>
        signal?.addEventListener("abort", () => resolve()),
      );
    });
    const id = await queue.send("migration-connector", {
      connectorId: crypto.randomUUID(),
      step: 1,
    });
    const draining = dispatcher.drain(Date.now() + 60 * 60_000);
    await started.promise;
    // Past the run's five-minute limit.
    await vi.advanceTimersByTimeAsync(5 * 60_000 + 1000);
    await draining;
    expect(await stateOf(id)).toBe("created");
  });
});
