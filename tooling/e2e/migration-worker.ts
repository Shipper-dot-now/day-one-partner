import { createServer } from "node:http";
import { createDb } from "@dop/db";
import { createLogger } from "@dop/logger";
import { createBoss, declareQueues } from "@dop/queue";
import { createTokenCipher } from "@dop/stripe";
import { z } from "zod";
import { registerConnectorJobs } from "../../apps/worker/src/migrations/connector-jobs.ts";
import { registerMigrationJobs } from "../../apps/worker/src/migrations/jobs.ts";
import { connectorSource } from "./connector-source.ts";

const env = z
  .object({
    DATABASE_URL: z.url(),
    TOKEN_ENCRYPTION_KEY: z.string(),
    WEB_URL: z.url(),
    WORKER_PORT: z.coerce.number().int().positive().default(3202),
  })
  .parse(process.env);
const database = createDb(env.DATABASE_URL);
const boss = createBoss(env.DATABASE_URL, "worker");
const logger = createLogger("migration-e2e-worker", "warn");
boss.on("error", () => logger.error("Migration test queue error"));
await boss.start();
await declareQueues(boss);
await registerMigrationJobs(boss, { db: database.db, boss, logger });
await registerConnectorJobs(boss, {
  db: database.db,
  boss,
  logger,
  cipher: createTokenCipher(env.TOKEN_ENCRYPTION_KEY),
  webUrl: env.WEB_URL,
  stripeFor: () =>
    Promise.reject(new Error("Unexpected Stripe fixture request")),
  fetch: connectorSource,
});
const health = createServer((_request, response) => {
  response.writeHead(200);
  response.end("ready");
});
health.listen(env.WORKER_PORT, "127.0.0.1");
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    health.close();
    void boss
      .stop({ graceful: true, timeout: 30_000 })
      .then(() => database.close())
      .finally(() => process.exit(0));
  });
}
