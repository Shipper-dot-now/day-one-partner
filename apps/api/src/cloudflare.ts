import { createDb, createRequestDatabase } from "@dop/db";
import { consoleDestination, createLogger } from "@dop/logger";
import {
  createJobQueue,
  createWakeups,
  sendWakeups,
  type WakeQueue,
} from "@dop/queue";
import { sql } from "drizzle-orm";
import type { ExecutionContext } from "hono";
import { createApp } from "./app.ts";
import { workersClientMetadataFetch } from "./auth/client-metadata-fetch.ts";
import { appDeps } from "./deps.ts";
import { loadEnv } from "./env.ts";
import { kvSightingGate, type SightingKv } from "./tracking/sighting-gate.ts";

/** The Worker's bindings (wrangler.jsonc) and its settings and secrets. */
type Bindings = {
  /** Neon, through Hyperdrive's connection pool. */
  HYPERDRIVE: { connectionString: string };
  /** Wakes the worker when jobs are queued (see @dop/queue's dispatcher). */
  JOBS: WakeQueue;
  /** KV namespace dop-state: remembers which sites reported recently. */
  STATE: SightingKv;
} & Record<string, unknown>;

/** Settings as loadEnv reads them: the Worker's text values. */
function settingsOf(bindings: Bindings) {
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(bindings)) {
    if (typeof value === "string") values[key] = value;
  }
  return loadEnv({
    ...values,
    DATABASE_URL: bindings.HYPERDRIVE.connectionString,
    CLIENT_IP_SOURCE: "cloudflare",
  });
}

// Built once per isolate. A connection can't outlive its request on
// Workers, so `db` points at each request's own (createRequestDatabase).
const requestDb = createRequestDatabase();
const wakeups = createWakeups();
let built: {
  app: ReturnType<typeof createApp>;
  logger: ReturnType<typeof createLogger>;
} | null = null;

function appFor(bindings: Bindings) {
  if (built) return built;
  const env = settingsOf(bindings);
  const logger = createLogger("api", env.LOG_LEVEL, consoleDestination);
  const app = createApp(
    appDeps(env, {
      logger,
      db: requestDb.db,
      boss: createJobQueue(requestDb.db, { onQueued: wakeups.wake }),
      // Each request has its own connection, so this can't queue behind
      // other requests' queries.
      checkDatabase: async () => {
        await requestDb.db.execute(sql`select 1`);
      },
      trackerSource: null,
      sightingGate: kvSightingGate(bindings.STATE),
      fetchClientMetadata: workersClientMetadataFetch,
    }),
  );
  built = { app, logger };
  return built;
}

/**
 * The API on Cloudflare Workers. Each request opens its own connection
 * through Hyperdrive, which pools the real ones to Neon. Jobs it queued
 * wake the worker after the request, when their transactions have
 * committed.
 */
export default {
  async fetch(
    request: Request,
    bindings: Bindings,
    context: ExecutionContext,
  ): Promise<Response> {
    const { app, logger } = appFor(bindings);
    // Not closed: the runtime closes a request's sockets when it ends, as
    // in Cloudflare's own Hyperdrive examples. Closing it ourselves makes
    // the Postgres driver report the closed socket as an unhandled error.
    const database = createDb(bindings.HYPERDRIVE.connectionString, {
      maxConnections: 5,
    });
    const { result, delays } = await wakeups.collect(async () =>
      requestDb.run(database.db, () => app.fetch(request, bindings, context)),
    );
    if (delays.length) {
      // A lost wake-up only delays its jobs until the next cron sweep.
      context.waitUntil(
        sendWakeups(bindings.JOBS, delays).catch((error: unknown) =>
          logger.error({ err: error }, "waking the worker failed"),
        ),
      );
    }
    return result;
  },
};
