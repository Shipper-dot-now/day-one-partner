import { integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * Request counts per caller, for rate limits that must hold across every
 * server (or Worker isolate) at once. Keyed by caller, not workspace: the
 * callers are visitors' IPs.
 */
export const rateLimits = pgTable("rate_limits", {
  key: text().primaryKey(),
  count: integer().notNull(),
  /** When this window ends and the count starts again. */
  resetAt: timestamp({ withTimezone: true }).notNull(),
});
