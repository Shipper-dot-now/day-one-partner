import { createDb, createRequestDatabase } from "@dop/db";
import { consoleDestination, createLogger } from "@dop/logger";
import {
  createJobDispatcher,
  createJobQueue,
  createWakeups,
  dueSchedules,
  type JobDispatcher,
  jobs,
  sendWakeups,
  type WakeQueue,
} from "@dop/queue";
import { jobDeps } from "./deps.ts";
import { loadEnv } from "./env.ts";
import { registerJobs } from "./jobs.ts";
import {
  keySyncRest,
  keySyncResting,
  type StateStore,
} from "./key-sync-gate.ts";

/** The Worker's bindings (wrangler.jsonc) and its settings and secrets. */
type Bindings = {
  /** Neon, through Hyperdrive's connection pool. */
  HYPERDRIVE: { connectionString: string };
  /** Wake-ups: a message means jobs are due (see @dop/queue's dispatcher). */
  JOBS: WakeQueue;
  /** A little state kept off the database, so it can sleep. */
  STATE: StateStore;
} & Record<string, unknown>;

type ExecutionContext = { waitUntil(promise: Promise<unknown>): void };

/** Every this many minutes, the cron run also tidies and drains the queue. */
const SWEEP_MINUTES = 15;
/**
 * How long one run keeps claiming jobs. Cloudflare stops it at 15 minutes,
 * and the daily check of a busy account can take 10 on its own, so the last
 * job claimed still has time to finish. The rest wake a new run.
 */
const DRAIN_MS = 4 * 60_000;

// Built once per isolate. A connection can't outlive its invocation on
// Workers, so `db` points at each invocation's own (createRequestDatabase).
const requestDb = createRequestDatabase();
const wakeups = createWakeups();
let built: ReturnType<typeof build> | null = null;

function build(bindings: Bindings) {
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(bindings)) {
    if (typeof value === "string") values[key] = value;
  }
  const env = loadEnv({
    ...values,
    DATABASE_URL: bindings.HYPERDRIVE.connectionString,
  });
  const logger = createLogger("worker", env.LOG_LEVEL, consoleDestination);
  const db = requestDb.db;
  const dispatcher = createJobDispatcher({ db, logger, wake: wakeups.wake });
  registerJobs(
    dispatcher,
    jobDeps(env, {
      db,
      logger,
      boss: createJobQueue(db, { onQueued: wakeups.wake }),
      keySyncRest: keySyncRest(bindings.STATE, logger),
    }),
  );
  return { dispatcher, logger };
}

/**
 * Runs `task` with this invocation's own database connection, then sends
 * the wake-ups it asked for; the function it returns picks which to send.
 */
async function invocation(
  bindings: Bindings,
  context: ExecutionContext,
  task: (dispatcher: JobDispatcher) => Promise<(delays: number[]) => number[]>,
): Promise<void> {
  built ??= build(bindings);
  const { dispatcher, logger } = built;
  // Not closed: the runtime closes it when the invocation ends.
  const database = createDb(bindings.HYPERDRIVE.connectionString, {
    maxConnections: 5,
  });
  const { result: keep, delays } = await wakeups.collect(() =>
    requestDb.run(database.db, () => task(dispatcher)),
  );
  const wanted = keep(delays);
  if (!wanted.length) return;
  // A lost wake-up only delays its jobs until the next sweep.
  context.waitUntil(
    sendWakeups(bindings.JOBS, wanted).catch((error: unknown) =>
      logger.error({ err: error }, "waking the worker failed"),
    ),
  );
}

/**
 * The worker on Cloudflare: a cron run each minute queues scheduled jobs
 * (and every 15 minutes tidies the queue), and each queue message wakes it
 * to run the jobs that are due. The jobs themselves stay in Postgres, so
 * a message can be lost or repeated without losing or repeating a job.
 */
export default {
  scheduled(
    controller: { scheduledTime: number },
    bindings: Bindings,
    context: ExecutionContext,
  ): Promise<void> {
    const at = new Date(controller.scheduledTime);
    return invocation(bindings, context, async (dispatcher) => {
      let due = dueSchedules(dispatcher.schedules(), at);
      const keySync = jobs.stripeKeySyncDue.name;
      // The tidy-up wakes the database anyway, so the check never skips then.
      const sweep = at.getUTCMinutes() % SWEEP_MINUTES === 0;
      if (
        !sweep &&
        due.some(({ name }) => name === keySync) &&
        (await keySyncResting(bindings.STATE, at))
      ) {
        due = due.filter(({ name }) => name !== keySync);
      }
      // Nothing due: the database isn't touched, so it can sleep.
      if (due.length) await dispatcher.fire(at, due);
      if (sweep) await dispatcher.maintain();
      return (delays) => delays;
    });
  },

  queue(
    _batch: unknown,
    bindings: Bindings,
    context: ExecutionContext,
  ): Promise<void> {
    return invocation(bindings, context, async (dispatcher) => {
      const { done } = await dispatcher.drain(Date.now() + DRAIN_MS);
      // Jobs queued for now were run by this drain once it finished.
      return (delays) => (done ? delays.filter((delay) => delay > 0) : delays);
    });
  },
};
