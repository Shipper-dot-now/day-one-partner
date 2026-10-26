import { lt, sql } from "drizzle-orm";
import type { Executor } from "./client.ts";
import { rateLimits } from "./schema/rate-limits.ts";

/** At most `max` requests per `window` seconds. */
export type RateLimitRule = { window: number; max: number };

/**
 * Counts requests against a limit. The same shape as Better Auth's
 * customStorage, so one store serves sign-in limits and our own.
 */
export type RateLimiter = {
  consume: (
    key: string,
    rule: RateLimitRule,
  ) => Promise<{ allowed: boolean; retryAfter: number | null }>;
};

/**
 * A fixed-window limiter in Postgres: counting and checking are one
 * statement, so simultaneous requests can't all slip under the limit.
 */
export function databaseRateLimiter(db: Executor): RateLimiter {
  return {
    consume: async (key, rule) => {
      const [row] = await db
        .insert(rateLimits)
        .values({
          key,
          count: 1,
          resetAt: sql`now() + make_interval(secs => ${rule.window})`,
        })
        .onConflictDoUpdate({
          target: rateLimits.key,
          set: {
            count: sql`case when ${rateLimits.resetAt} <= now() then 1 else ${rateLimits.count} + 1 end`,
            resetAt: sql`case when ${rateLimits.resetAt} <= now() then excluded.reset_at else ${rateLimits.resetAt} end`,
          },
        })
        .returning({
          count: rateLimits.count,
          seconds: sql<number>`ceil(extract(epoch from ${rateLimits.resetAt} - now()))::int`,
        });
      if (!row || row.count <= rule.max) {
        return { allowed: true, retryAfter: null };
      }
      return { allowed: false, retryAfter: Math.max(1, row.seconds) };
    },
  };
}

/** Deletes windows that have ended; returns how many. */
export async function pruneRateLimits(db: Executor): Promise<number> {
  const deleted = await db
    .delete(rateLimits)
    .where(lt(rateLimits.resetAt, sql`now()`))
    .returning({ key: rateLimits.key });
  return deleted.length;
}
