import { createDb } from "@dop/db";
import { createLogger, exitOnFatalErrors } from "@dop/logger";
import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { loadEnv } from "./env.ts";

const env = loadEnv();
const logger = createLogger("api", env.LOG_LEVEL);
exitOnFatalErrors(logger);

const database = createDb(env.DATABASE_URL);
const app = createApp({ checkDatabase: database.ping, logger });

const server = serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  logger.info({ port: info.port }, "api listening");
});

// Railway sends SIGTERM on deploy: stop taking requests, let in-flight ones
// finish, then release the database pool.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    logger.info({ signal }, "api shutting down");
    server.close(() => {
      void database.close().finally(() => process.exit(0));
    });
  });
}
