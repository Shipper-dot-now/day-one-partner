import { type SQL, sql } from "drizzle-orm";
import { type Db, PgBoss } from "pg-boss";
import { z } from "zod";

/** Every background job type, with the payload it carries. */
export const jobs = {
  /** Act on one stored provider event (see the provider_events table). */
  stripeEvent: {
    name: "stripe-event",
    payload: z.object({ eventId: z.uuid() }),
  },
  /** Every minute: queue a fetch for each restricted-key connection. */
  stripeKeySyncDue: {
    name: "stripe-key-sync-due",
    payload: z.object({}),
  },
  /** Fetch one restricted-key connection's new events from Stripe. */
  stripeKeySync: {
    name: "stripe-key-sync",
    payload: z.object({ connectionId: z.uuid() }),
  },
  /** Daily: queue a check against Stripe for every connection. */
  reconcileDue: {
    name: "reconcile-due",
    payload: z.object({}),
  },
  /** Compare one connection's records with Stripe and fill any gaps. */
  reconcile: {
    name: "reconcile",
    payload: z.object({ connectionId: z.uuid() }),
  },
} as const;

export type StripeEventJob = z.infer<typeof jobs.stripeEvent.payload>;

/**
 * Producers (the API) only enqueue; the worker also runs maintenance and
 * schedules. Both may create pg-boss's schema, under its own advisory lock.
 */
export function createBoss(
  connectionString: string,
  role: "producer" | "worker",
): PgBoss {
  const producer = role === "producer";
  return new PgBoss({
    connectionString,
    supervise: !producer,
    schedule: !producer,
    max: producer ? 2 : 10,
  });
}

/** Declares every queue with its retry policy. Idempotent; call on startup. */
export async function declareQueues(boss: PgBoss): Promise<void> {
  await boss.createQueue(jobs.stripeEvent.name, {
    // Stripe events must not be dropped: back off up to ~10 minutes between
    // tries, for roughly a day, before the job fails for a human to inspect.
    retryLimit: 150,
    retryBackoff: true,
    retryDelayMax: 600,
  });
  // A missed run is caught up by the next one a minute later, so neither
  // queue retries, and `exclusive` keeps one queued-or-running job (per
  // connection, keyed by its id) so fetches never overlap.
  await boss.createQueue(jobs.stripeKeySyncDue.name, {
    policy: "exclusive",
    retryLimit: 0,
  });
  await boss.createQueue(jobs.stripeKeySync.name, {
    policy: "exclusive",
    retryLimit: 0,
  });
  // A failed check is recorded as a failed run and tried again tomorrow.
  await boss.createQueue(jobs.reconcileDue.name, {
    policy: "exclusive",
    retryLimit: 0,
  });
  await boss.createQueue(jobs.reconcile.name, {
    policy: "exclusive",
    retryLimit: 0,
  });
}

type SqlExecutor = { execute: (query: SQL) => PromiseLike<Iterable<unknown>> };

/**
 * Lets pg-boss write through an open Drizzle transaction, so a job is
 * committed or rolled back together with the data it refers to: a stored
 * event can never lose its job, and a job never points at a rolled-back row.
 */
export function transactionDb(tx: SqlExecutor): Db {
  return {
    async executeSql(text, values = []) {
      const rows = await tx.execute(withParameters(text, values));
      return { rows: Array.from(rows) };
    },
  };
}

/** Rebuilds pg-boss's `$1`-style SQL as a parameterised Drizzle query. */
function withParameters(text: string, values: readonly unknown[]): SQL {
  const parts = text.split(/\$(\d+)/);
  return sql.join(
    parts.map((part, i) =>
      i % 2 === 0 ? sql.raw(part) : sql`${values[Number(part) - 1]}`,
    ),
  );
}

export type { PgBoss } from "pg-boss";
