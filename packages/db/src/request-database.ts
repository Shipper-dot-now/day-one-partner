import { AsyncLocalStorage } from "node:async_hooks";
import type { Database } from "./client.ts";

/**
 * One `db` that everything can be built on once, whose calls go to the
 * connection opened for the current request. Cloudflare Workers can't use a
 * connection from one request in another, so each request (or queue batch,
 * or cron run) opens its own through Hyperdrive's pool and runs inside
 * `run`. Outside `run`, calls go to `fallback`, or fail when there is none:
 * on Workers that would be a query no request owns.
 */
export function createRequestDatabase(options: { fallback?: Database } = {}) {
  const current = new AsyncLocalStorage<Database>();
  const active = (): Database => {
    const db = current.getStore() ?? options.fallback;
    if (!db) throw new Error("No database is open for this request");
    return db;
  };
  const db = new Proxy({} as Database, {
    get(_target, property) {
      const target = active();
      const value: unknown = Reflect.get(target, property, target);
      // Bound, so methods see the real client and its private fields.
      return typeof value === "function" ? value.bind(target) : value;
    },
    has: (_target, property) => Reflect.has(active(), property),
  });
  return {
    db,
    /** Runs `task` with `db` pointing at `database`. */
    run: <T>(database: Database, task: () => T): T =>
      current.run(database, task),
  };
}
