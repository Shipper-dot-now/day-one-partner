import { createServer } from "node:http";
import { createDb } from "@dop/db";
import { createLogger } from "@dop/logger";
import { createJobQueue, createJobRunner } from "@dop/queue";
import { createTokenCipher, type Stripe } from "@dop/stripe";
import { z } from "zod";
import { registerConnectorJobs } from "../../apps/worker/src/migrations/connector-jobs.ts";
import { registerMigrationJobs } from "../../apps/worker/src/migrations/jobs.ts";
import { registerWebhookJobs } from "../../apps/worker/src/webhooks/jobs.ts";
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
const logger = createLogger("migration-e2e-worker", "warn");
const boss = createJobQueue(database.db);
const runner = createJobRunner({ db: database.db, logger });
registerMigrationJobs(runner, { db: database.db, boss, logger });
registerConnectorJobs(runner, {
  db: database.db,
  boss,
  logger,
  cipher: createTokenCipher(env.TOKEN_ENCRYPTION_KEY),
  webUrl: env.WEB_URL,
  // A Stripe account with none of the source's customers in it: matching
  // by email finds nobody, and any other request is unexpected.
  stripeFor: () =>
    Promise.resolve({
      customers: { list: () => Promise.resolve({ data: [] }) },
    } as unknown as Stripe),
  fetch: connectorSource,
});
// Webhook endpoints answer here, never on the network: 204, or 500 for an
// address with "fail" in it.
registerWebhookJobs(runner, {
  db: database.db,
  logger,
  cipher: createTokenCipher(env.TOKEN_ENCRYPTION_KEY),
  webUrl: env.WEB_URL,
  webhookFetch: (input) =>
    Promise.resolve(
      new Response(null, {
        status: String(input).includes("fail") ? 500 : 204,
      }),
    ),
});
runner.start();
const health = createServer((_request, response) => {
  response.writeHead(200);
  response.end("ready");
});
health.listen(env.WORKER_PORT, "127.0.0.1");
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    health.close();
    void runner
      .stop(30_000)
      .then(() => database.close())
      .finally(() => process.exit(0));
  });
}
