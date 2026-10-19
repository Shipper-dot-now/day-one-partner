import { createDb } from "@dop/db";
import { createLogger, exitOnFatalErrors } from "@dop/logger";
import { createBoss, declareQueues } from "@dop/queue";
import { createTokenCipher } from "@dop/stripe";
import { createEmailTransport } from "./email.ts";
import { loadEnv } from "./env.ts";
import { registerJobs } from "./jobs.ts";

const env = loadEnv();
const logger = createLogger("worker", env.LOG_LEVEL);
exitOnFatalErrors(logger);

const database = createDb(env.DATABASE_URL);

// pg-boss keeps its queue tables in the same Postgres as the app, so the API
// enqueues a job in the same transaction as the data it processes.
const boss = createBoss(env.DATABASE_URL_DIRECT ?? env.DATABASE_URL, "worker");
boss.on("error", (error) => logger.error({ err: error }, "pg-boss error"));

await boss.start();
await declareQueues(boss);
await registerJobs(boss, {
  db: database.db,
  logger,
  emailTransport: createEmailTransport(env, logger),
  boss,
  cipher: createTokenCipher(env.TOKEN_ENCRYPTION_KEY),
});
logger.info("worker started");

// Railway sends SIGTERM on deploy: stop fetching new jobs and give running
// ones time to finish before exiting.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    logger.info({ signal }, "worker shutting down");
    void boss
      .stop({ graceful: true, timeout: 30_000 })
      .then(() => database.close())
      .finally(() => process.exit(0));
  });
}
