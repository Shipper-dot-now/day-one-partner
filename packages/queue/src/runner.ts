import type { Database } from "@dop/db";
import type { Logger } from "@dop/logger";
import { definitionOf } from "./definitions.ts";
import { fireSchedules, maintainQueue, type Schedule } from "./maintenance.ts";
import { type Handler, runOne, type WorkOptions } from "./run-one.ts";
import { claimJobs } from "./store.ts";

const MAINTENANCE_MS = 60_000;
const SCHEDULE_CHECK_MS = 15_000;

/** A sleep that `stop()` can cut short. */
function pause(ms: number, stopping: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    stopping.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

type Loop = {
  deps: { db: Database; logger: Logger };
  stopping: AbortSignal;
  /** Every run in flight in this process, for a graceful stop. */
  running: Set<Promise<void>>;
};

/** Claims what this loop has room for; a database hiccup claims nothing. */
function claimFor(loop: Loop, name: string, free: number) {
  if (free <= 0) return Promise.resolve([]);
  return claimJobs(loop.deps.db, name, free).catch((error: unknown) => {
    loop.deps.logger.error({ err: error, job: name }, "claiming jobs failed");
    return [];
  });
}

/** One job type's loop: keeps up to `localConcurrency` runs going. */
async function poll(
  loop: Loop,
  {
    name,
    handler,
    options,
  }: { name: string; handler: Handler; options: WorkOptions },
) {
  const concurrency = options.localConcurrency ?? 1;
  const idleMs = (options.pollingIntervalSeconds ?? 2) * 1000;
  const mine = new Set<Promise<void>>();
  while (!loop.stopping.aborted) {
    const free = concurrency - mine.size;
    const claimed = await claimFor(loop, name, free);
    for (const job of claimed) {
      const run = runOne(loop.deps, job, handler)
        .then(() => undefined)
        .finally(() => {
          mine.delete(run);
          loop.running.delete(run);
        });
      mine.add(run);
      loop.running.add(run);
    }
    if (claimed.length < free) await pause(idleMs, loop.stopping);
    else if (free === 0) {
      await Promise.race([...mine, pause(idleMs, loop.stopping)]);
    }
  }
  // Includes a run claimed just as stop() began, which stop() didn't see.
  await Promise.allSettled(mine);
}

/** Runs a task every `ms` until stopped; a failure waits for the next turn. */
async function every(loop: Loop, ms: number, task: () => Promise<unknown>) {
  while (!loop.stopping.aborted) {
    await task().catch((error: unknown) =>
      loop.deps.logger.error({ err: error }, "queue upkeep failed"),
    );
    await pause(ms, loop.stopping);
  }
}

/**
 * The worker process's side of the queue: polls each job type it handles,
 * fires schedules, and keeps the queue tidy. Several processes can run it
 * at once; each job still runs once.
 */
export function createJobRunner(deps: { db: Database; logger: Logger }) {
  const stopping = new AbortController();
  const loop: Loop = { deps, stopping: stopping.signal, running: new Set() };
  const loops: Promise<void>[] = [];
  const schedules: Schedule[] = [];

  return {
    /** Starts polling for one job type. */
    work(name: string, options: WorkOptions, handler: Handler): void {
      definitionOf(name);
      loops.push(poll(loop, { name, handler, options }));
    },
    /** Runs a job type on a cron schedule (UTC), once a minute at most. */
    schedule(entry: Schedule): void {
      schedules.push(entry);
    },
    /** The schedules registered so far. */
    schedules(): readonly Schedule[] {
      return schedules;
    },
    /** Starts schedules and upkeep; call once every job type is registered. */
    start(): void {
      loops.push(
        every(loop, SCHEDULE_CHECK_MS, () =>
          fireSchedules(deps.db, schedules, new Date()),
        ),
        every(loop, MAINTENANCE_MS, () => maintainQueue(deps.db)),
      );
    },
    /** Stops taking work and waits (up to `timeoutMs`) for runs in flight. */
    async stop(timeoutMs = 30_000): Promise<void> {
      stopping.abort();
      await Promise.race([
        Promise.allSettled([...loops, ...loop.running]),
        new Promise((resolve) => setTimeout(resolve, timeoutMs)),
      ]);
    },
  };
}

export type JobRunner = ReturnType<typeof createJobRunner>;
