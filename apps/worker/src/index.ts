import { createIpHasher } from "@dop/core";
import { createDb } from "@dop/db";
import { createLogger, exitOnFatalErrors } from "@dop/logger";
import { createBoss, declareQueues } from "@dop/queue";
import {
  billingConfig,
  createConnectionStore,
  createStripeAppOAuth,
  createStripeClient,
  createTokenCipher,
  isLiveKey,
} from "@dop/stripe";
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
const cipher = createTokenCipher(env.TOKEN_ENCRYPTION_KEY);
// Only token refresh is needed here, so no install link.
const connections = createConnectionStore({
  db: database.db,
  cipher,
  oauth: createStripeAppOAuth({ secretKey: env.STRIPE_SECRET_KEY }),
});

await registerJobs(boss, {
  db: database.db,
  logger,
  emailTransport: createEmailTransport(env, logger),
  boss,
  cipher,
  hashIp: createIpHasher(env.TOKEN_ENCRYPTION_KEY),
  webUrl: env.WEB_URL,
  livemode: isLiveKey(env.STRIPE_SECRET_KEY),
  billing: billingConfig(env),
  billingStripe: createStripeClient(env.STRIPE_SECRET_KEY),
  stripeFor: async (connectionId) =>
    createStripeClient(await connections.credential(connectionId)),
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
