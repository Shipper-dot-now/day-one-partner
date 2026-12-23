import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { createDatabaseProbe, createDb } from "@dop/db";
import { createLogger } from "@dop/logger";
import { exitOnFatalErrors } from "@dop/logger/node";
import { createJobQueue } from "@dop/queue";
import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { appDeps } from "./deps.ts";
import { loadEnv } from "./env.ts";
import { readTrackerSource } from "./tracking/read-tracker.ts";

// The API on Node, for local development and the end-to-end tests.
// Deployed, it runs on Cloudflare Workers (cloudflare.ts).
const env = loadEnv();
const logger = createLogger("api", env.LOG_LEVEL);
exitOnFatalErrors(logger);

const database = createDb(env.DATABASE_URL);

const app = createApp(
  appDeps(env, {
    logger,
    db: database.db,
    // Jobs are rows in the same database; the API only queues them.
    boss: createJobQueue(database.db),
    checkDatabase: createDatabaseProbe(env.DATABASE_URL),
    trackerSource: readTrackerSource(),
    sightingGate: null,
    // Resolves DNS once and pins the connection to a public address.
    fetchClientMetadata: fetchClientMetadataResource,
  }),
);

const server = serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  logger.info({ port: info.port }, "api listening");
});

// On Ctrl-C or SIGTERM: stop taking requests, let in-flight ones finish,
// then release the database pool.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    logger.info({ signal }, "api shutting down");
    server.close(() => {
      void database.close().finally(() => process.exit(0));
    });
  });
}
