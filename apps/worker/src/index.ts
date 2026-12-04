import { createDb } from "@dop/db";
import { createLogger } from "@dop/logger";
import { exitOnFatalErrors } from "@dop/logger/node";
import { createJobQueue, createJobRunner } from "@dop/queue";
import { jobDeps } from "./deps.ts";
import { loadEnv } from "./env.ts";
import { registerJobs } from "./jobs.ts";
import { guardedFetch } from "./webhooks/node-egress.ts";

// The worker on Node, for local development and the end-to-end tests: it
// polls the queue. Deployed, it runs on Cloudflare (cloudflare.ts).
const env = loadEnv();
const logger = createLogger("worker", env.LOG_LEVEL);
exitOnFatalErrors(logger);

const database = createDb(env.DATABASE_URL);

// Jobs are rows in the same Postgres as the app (queue_jobs), so the API
// queues a job in the same transaction as the data it processes.
const boss = createJobQueue(database.db);
const runner = createJobRunner({ db: database.db, logger });

registerJobs(runner, {
  ...jobDeps(env, { db: database.db, logger, boss }),
  // On Node the worker may sit inside a private network: webhooks go only
  // to public addresses, checked when the name resolves (node-egress.ts).
  webhookFetch: guardedFetch(),
});
runner.start();
logger.info("worker started");

// On Ctrl-C or SIGTERM: stop fetching new jobs and give running ones time
// to finish before exiting.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    logger.info({ signal }, "worker shutting down");
    void runner
      .stop(30_000)
      .then(() => database.close())
      .finally(() => process.exit(0));
  });
}
