import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Background work, kept in the same database as the data it's about, so a
 * job is written in the same transaction as that data and commits or rolls
 * back with it. A job waits (`created`), runs (`active`, holding a lease
 * it renews), then is `completed`, `failed` once out of retries, or
 * `cancelled` when it wasn't started before `keepUntil`. A failed run goes
 * back to `created` after its retry delay. See @dop/queue for the rules.
 */
export const queueJobs = pgTable(
  "queue_jobs",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    name: text().notNull(),
    data: jsonb().notNull(),
    state: text({
      enum: ["created", "active", "completed", "failed", "cancelled"],
    })
      .notNull()
      .default("created"),
    /**
     * Which duplicates are refused, by name and `singletonKey`: exclusive
     * allows one waiting-or-running job, stately one waiting job (another
     * may be running), standard any number.
     */
    policy: text({ enum: ["standard", "exclusive", "stately"] })
      .notNull()
      .default("standard"),
    singletonKey: text(),
    startAfter: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** A job not started by then is dropped, e.g. an email whose link expired. */
    keepUntil: timestamp({ withTimezone: true }),
    retryCount: integer().notNull().default(0),
    retryLimit: integer().notNull(),
    /** Seconds before a retry; doubled per attempt when backing off. */
    retryDelay: integer().notNull(),
    retryBackoff: boolean().notNull(),
    retryDelayMax: integer(),
    /** How long one run may take in all before it's presumed dead. */
    expireSeconds: integer().notNull(),
    /** A running job renews this; past it, the run is presumed dead. */
    lockedUntil: timestamp({ withTimezone: true }),
    /**
     * Set afresh each time the job is claimed, so a run that overran and
     * was claimed again can't settle the newer run.
     */
    runId: uuid(),
    /** How long a finished job is kept, for investigating. */
    deleteAfterSeconds: integer().notNull(),
    lastError: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp({ withTimezone: true }),
    completedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    index("queue_jobs_due_idx")
      .on(table.name, table.startAfter)
      .where(sql`${table.state} = 'created'`),
    index("queue_jobs_lease_idx")
      .on(table.lockedUntil)
      .where(sql`${table.state} = 'active'`),
    index("queue_jobs_finished_idx")
      .on(table.completedAt)
      .where(sql`${table.state} in ('completed', 'failed', 'cancelled')`),
    uniqueIndex("queue_jobs_exclusive_key")
      .on(table.name, sql`coalesce(${table.singletonKey}, '')`)
      .where(
        sql`${table.policy} = 'exclusive' and ${table.state} in ('created', 'active')`,
      ),
    uniqueIndex("queue_jobs_stately_key")
      .on(table.name, sql`coalesce(${table.singletonKey}, '')`)
      .where(sql`${table.policy} = 'stately' and ${table.state} = 'created'`),
    check(
      "queue_jobs_counts_check",
      sql`${table.retryCount} >= 0 and ${table.retryLimit} >= 0 and ${table.expireSeconds} > 0`,
    ),
  ],
);

/**
 * Which minutes each schedule has fired for: every worker replica checks
 * the schedules, and the first to claim a minute is the one that queues it.
 */
export const queueScheduleRuns = pgTable(
  "queue_schedule_runs",
  {
    name: text().notNull(),
    minute: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.name, table.minute] })],
);

export type QueueJob = typeof queueJobs.$inferSelect;
