import { createDb } from "@dop/db";
import { createLogger, exitOnFatalErrors } from "@dop/logger";
import { createBoss, declareQueues } from "@dop/queue";
import {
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
import { createIpHasher } from "./lib/ip-hash.ts";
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

const app = createApp({
  logger,
  db: database.db,
  checkDatabase: database.ping,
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
    mailer: createMailer({
      resendApiKey: env.RESEND_API_KEY,
      from: env.EMAIL_FROM,
      logger,
    }),
  }),
  stateSigner: createStateSigner(env.BETTER_AUTH_SECRET),
  hashIp: createIpHasher(env.BETTER_AUTH_SECRET),
  urls: { web: env.WEB_URL },
  stripe: {
    client: createStripeClient(env.STRIPE_SECRET_KEY),
    livemode: isLiveKey(env.STRIPE_SECRET_KEY),
    webhookSecret: env.STRIPE_WEBHOOK_SECRET,
    clientFor: createStripeClient,
    oauth,
    connections: createConnectionStore({
      db: database.db,
      cipher: createTokenCipher(env.TOKEN_ENCRYPTION_KEY),
      oauth,
    }),
  },
});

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
