import type { Database } from "@dop/db";
import type { Logger } from "@dop/logger";
import { definitionOf } from "./definitions.ts";
import { fireSchedules, maintainQueue, type Schedule } from "./maintenance.ts";
import { type Handler, runOne, type WorkOptions } from "./run-one.ts";
import { claimJobs, hasDueJobs } from "./store.ts";

type Worker = { handler: Handler; concurrency: number };

type DispatcherDeps = {
  db: Database;
  logger: Logger;
  /**
   * Asks to be woken in `delaySeconds` (0: now) because a job will be due
   * then: a retry, or work left when time ran out. On Cloudflare this
   * sends a delayed queue message (see wakeups.ts).
   */
  wake: (delaySeconds: number) => void;
};

/**
 * The queue's worker side on Cloudflare, where nothing runs between
 * invocations: a queue message or cron run calls `drain`, which runs due
 * jobs until none is left or time is up. It claims jobs exactly as the
 * Node runner does, so the two can share a queue while moving over.
 */
export function createJobDispatcher(deps: DispatcherDeps) {
  const workers = new Map<string, Worker>();
  const schedules: Schedule[] = [];

  /** Claims and runs one round of every job type; how many ran. */
  async function round(): Promise<number> {
    const counts = await Promise.all(
      [...workers].map(async ([name, worker]) => {
        const claimed = await claimJobs(deps.db, name, worker.concurrency);
        const retries = await Promise.all(
          claimed.map((job) => runOne(deps, job, worker.handler)),
        );
        for (const seconds of retries) {
          if (seconds !== null) deps.wake(seconds);
        }
        return claimed.length;
      }),
    );
    return counts.reduce((sum, count) => sum + count, 0);
  }

  return {
    work(name: string, options: WorkOptions, handler: Handler): void {
      definitionOf(name);
      workers.set(name, {
        handler,
        concurrency: options.localConcurrency ?? 1,
      });
    },
    schedule(entry: Schedule): void {
      schedules.push(entry);
    },
    /** The schedules registered so far. */
    schedules(): readonly Schedule[] {
      return schedules;
    },
    /**
     * Runs due jobs until none is left, or until `deadline` (ms since the
     * epoch), when it asks to be woken again for the rest. Returns how
     * many ran and whether it finished.
     */
    async drain(deadline: number): Promise<{ ran: number; done: boolean }> {
      let ran = 0;
      if (!(await hasDueJobs(deps.db, [...workers.keys()]))) {
        return { ran, done: true };
      }
      while (Date.now() < deadline) {
        const count = await round();
        ran += count;
        if (count === 0) return { ran, done: true };
      }
      deps.wake(0);
      return { ran, done: false };
    },
    /** Queues the scheduled jobs due at `at`, and wakes the worker for them. */
    async fire(at: Date, due: readonly Schedule[] = schedules) {
      const fired = await fireSchedules(deps.db, due, at);
      if (fired.length) deps.wake(0);
      return fired;
    },
    /** Tidies the queue (see maintainQueue) and wakes the worker after it. */
    async maintain() {
      const result = await maintainQueue(deps.db);
      deps.wake(0);
      return result;
    },
  };
}

export type JobDispatcher = ReturnType<typeof createJobDispatcher>;
