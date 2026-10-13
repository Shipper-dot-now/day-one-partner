import { createLogger, exitOnFatalErrors } from "@dop/logger";
import { PgBoss } from "pg-boss";
import { loadEnv } from "./env.ts";

const env = loadEnv();
const logger = createLogger("worker", env.LOG_LEVEL);
exitOnFatalErrors(logger);

// pg-boss keeps its queue tables in the same Postgres as the app, so a job can
// be enqueued in the same transaction as the data it processes: either both
// are saved or neither is.
const boss = new PgBoss(env.DATABASE_URL);
boss.on("error", (error) => logger.error({ err: error }, "pg-boss error"));

await boss.start();
logger.info("worker started");

// Railway sends SIGTERM on deploy: stop fetching new jobs and give running
// ones time to finish before exiting.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    logger.info({ signal }, "worker shutting down");
    void boss
      .stop({ graceful: true, timeout: 30_000 })
      .finally(() => process.exit(0));
  });
}
