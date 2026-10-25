import { createIpHasher } from "@dop/core";
import { createDatabaseProbe, createDb } from "@dop/db";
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
import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { createAuth } from "./auth/auth.ts";
import { loadEnv } from "./env.ts";
import { createStateSigner } from "./lib/signed-state.ts";
import { createMailer } from "./mailer.ts";

const env = loadEnv();
const logger = createLogger("api", env.LOG_LEVEL);
exitOnFatalErrors(logger);

const database = createDb(env.DATABASE_URL);
const boss = createBoss(
  env.DATABASE_URL_DIRECT ?? env.DATABASE_URL,
  "producer",
);
boss.on("error", (error) => logger.error({ err: error }, "pg-boss error"));
await boss.start();
await declareQueues(boss);

const oauth = createStripeAppOAuth({
  secretKey: env.STRIPE_SECRET_KEY,
  installUrl: env.STRIPE_APP_INSTALL_URL,
});
const cipher = createTokenCipher(env.TOKEN_ENCRYPTION_KEY);

const app = createApp({
  logger,
  db: database.db,
  checkDatabase: createDatabaseProbe(env.DATABASE_URL),
  boss,
  auth: createAuth({
    db: database.db,
    secret: env.BETTER_AUTH_SECRET,
    webUrl: env.WEB_URL,
    google:
      env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? {
            clientId: env.GOOGLE_CLIENT_ID,
            clientSecret: env.GOOGLE_CLIENT_SECRET,
          }
        : undefined,
    mailer: createMailer(boss),
  }),
  stateSigner: createStateSigner(env.BETTER_AUTH_SECRET),
  cipher,
  hashIp: createIpHasher(env.TOKEN_ENCRYPTION_KEY),
  credentialCipher: createTokenCipher(env.TOKEN_ENCRYPTION_KEY),
  urls: { web: env.WEB_URL },
  stripe: {
    client: createStripeClient(env.STRIPE_SECRET_KEY),
    livemode: isLiveKey(env.STRIPE_SECRET_KEY),
    webhookSecret: env.STRIPE_WEBHOOK_SECRET,
    clientFor: createStripeClient,
    oauth,
    connections: createConnectionStore({
      db: database.db,
      cipher,
      oauth,
    }),
  },
  billing: billingOf(env),
  staffEmails: env.STAFF_EMAILS,
  proxySecret: env.PROXY_SECRET ?? null,
});

/**
 * Billing is on with its webhook secret: subscriptions can't be followed
 * without it. env.ts asks for the secret whenever the env sets a price.
 */
function billingOf(settings: typeof env) {
  if (!settings.BILLING_WEBHOOK_SECRET) return null;
  return {
    defaults: billingConfig(settings),
    webhookSecret: settings.BILLING_WEBHOOK_SECRET,
  };
}

const server = serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  logger.info({ port: info.port }, "api listening");
});

// Railway sends SIGTERM on deploy: stop taking requests, let in-flight ones
// finish, then release the queue and database pools.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    logger.info({ signal }, "api shutting down");
    server.close(() => {
      void Promise.allSettled([
        boss.stop({ graceful: true }),
        database.close(),
      ]).finally(() => process.exit(0));
    });
  });
}
