import {
  type Executor,
  isUniqueViolation,
  type QueueJob,
  queueJobs,
} from "@dop/db";
import { and, eq, inArray, lte, sql } from "drizzle-orm";
import { definitionOf } from "./definitions.ts";

export type SendOptions = {
  /** The transaction to write the job in, so it commits with its data. */
  db?: Executor;
  /** Seconds to wait before the job may start. */
  startAfter?: number;
  /** Refuses a duplicate, by the job type's policy. */
  singletonKey?: string;
  /** A job not started by then is dropped. */
  keepUntil?: Date;
};

/**
 * The transaction a job is written in, so it's committed or rolled back
 * together with the data it refers to: a stored event can never lose its
 * job, and a job never points at a rolled-back row.
 */
export function transactionDb(tx: Executor): Executor {
  return tx;
}

/**
 * Queues a job, checking its payload against its type. Returns its id, or
 * null when the type's policy refused it as a duplicate.
 */
export async function insertJob(
  db: Executor,
  name: string,
  data: unknown,
  options: Omit<SendOptions, "db"> = {},
): Promise<string | null> {
  const { payload, settings } = definitionOf(name);
  const parsed = payload.parse(data);
  const startAfter = options.startAfter
    ? sql`now() + make_interval(secs => ${options.startAfter})`
    : sql`now()`;
  const [row] = await db
    .insert(queueJobs)
    .values({
      name,
      data: parsed,
      policy: settings.policy,
      singletonKey: options.singletonKey ?? null,
      startAfter,
      keepUntil: options.keepUntil ?? null,
      retryLimit: settings.retryLimit,
      retryDelay: settings.retryDelay,
      retryBackoff: settings.retryBackoff,
      retryDelayMax: settings.retryDelayMax ?? null,
      expireSeconds: settings.expireSeconds,
      deleteAfterSeconds: settings.deleteAfterSeconds,
    })
    .onConflictDoNothing()
    .returning({ id: queueJobs.id });
  return row?.id ?? null;
}

/** How long a claimed run holds its lease before renewing it. */
export function leaseSeconds(name: string): number {
  const { settings } = definitionOf(name);
  return settings.heartbeatSeconds
    ? settings.heartbeatSeconds * 2
    : settings.expireSeconds;
}

/**
 * Takes up to `limit` due jobs of one type to run, oldest first. Rows are
 * locked while claimed and skipped by other claimers, so each job runs
 * once however many workers poll. A stately job waits while another run
 * for its key is still going.
 */
export async function claimJobs(
  db: Executor,
  name: string,
  limit: number,
): Promise<QueueJob[]> {
  const rows = await db.execute<Record<string, unknown>>(sql`
    with next as (
      select j.id from queue_jobs j
      where j.name = ${name}
        and j.state = 'created'
        and j.start_after <= now()
        and (j.keep_until is null or j.keep_until > now())
        and not (j.policy = 'stately' and exists (
          select 1 from queue_jobs a
          where a.name = j.name and a.state = 'active'
            and coalesce(a.singleton_key, '') = coalesce(j.singleton_key, '')
        ))
      order by j.start_after, j.id
      for update skip locked
      limit ${limit}
    )
    update queue_jobs q
    set state = 'active',
        started_at = now(),
        run_id = gen_random_uuid(),
        locked_until = now() + make_interval(secs => ${leaseSeconds(name)})
    from next
    where q.id = next.id
    returning q.id`);
  const ids = Array.from(rows, (row) => String(row.id));
  if (ids.length === 0) return [];
  return await db.query.queueJobs.findMany({
    where: (table) => inArray(table.id, ids),
  });
}

/** One claim of a job: the row, and the id of this run. */
export type Claim = Pick<QueueJob, "id" | "name" | "runId">;

/**
 * This run's own claim, still going. A run that overran may have been
 * failed and claimed again by another worker; matching the run id keeps a
 * late finish from settling the newer run.
 */
function ownRun(claim: Claim) {
  return and(
    eq(queueJobs.id, claim.id),
    eq(queueJobs.state, "active"),
    claim.runId
      ? eq(queueJobs.runId, claim.runId)
      : sql`${queueJobs.runId} is null`,
  );
}

/** Renews a running job's lease; false if it's no longer this run's. */
export async function renewLease(db: Executor, claim: Claim): Promise<boolean> {
  const renewed = await db
    .update(queueJobs)
    .set({
      lockedUntil: sql`now() + make_interval(secs => ${leaseSeconds(claim.name)})`,
    })
    .where(ownRun(claim))
    .returning({ id: queueJobs.id });
  return renewed.length > 0;
}

export async function completeJob(db: Executor, claim: Claim): Promise<void> {
  await db
    .update(queueJobs)
    .set({ state: "completed", completedAt: sql`now()`, lockedUntil: null })
    .where(ownRun(claim));
}

/** Seconds until the next try: the delay, doubled per retry when backing off. */
const retryDelay = sql`case when ${queueJobs.retryBackoff}
  then least(${queueJobs.retryDelay} * power(2, ${queueJobs.retryCount}),
             coalesce(${queueJobs.retryDelayMax}, 2147483647))
  else ${queueJobs.retryDelay} end`;

/**
 * Records a failed run: back to waiting after its retry delay while it has
 * retries left, else failed for good. A stately job whose key has gained a
 * newer waiting job is simply failed: that one will do the work. Returns
 * the seconds until the retry, or null when there is none.
 */
export async function failJob(
  db: Executor,
  claim: Claim,
  error: string,
): Promise<number | null> {
  const where = ownRun(claim);
  const retries = sql`${queueJobs.retryCount} < ${queueJobs.retryLimit}`;
  try {
    const [row] = await db
      .update(queueJobs)
      .set({
        state: sql`case when ${retries} then 'created' else 'failed' end`,
        retryCount: sql`case when ${retries} then ${queueJobs.retryCount} + 1 else ${queueJobs.retryCount} end`,
        startAfter: sql`case when ${retries} then now() + make_interval(secs => ${retryDelay}) else ${queueJobs.startAfter} end`,
        completedAt: sql`case when ${retries} then null else now() end`,
        lockedUntil: null,
        lastError: error.slice(0, 2000),
      })
      .where(where)
      .returning({
        state: queueJobs.state,
        seconds: sql<number>`greatest(0, ceil(extract(epoch from ${queueJobs.startAfter} - now())))::int`,
      });
    return row?.state === "created" ? row.seconds : null;
  } catch (caught) {
    if (!isUniqueViolation(caught, "queue_jobs_stately_key")) throw caught;
    await db
      .update(queueJobs)
      .set({
        state: "failed",
        completedAt: sql`now()`,
        lockedUntil: null,
        lastError: `${error.slice(0, 1900)} (superseded by a newer job)`,
      })
      .where(where);
    return null;
  }
}

export type JobState = Pick<QueueJob, "id" | "name" | "state">;

export async function findJob(
  db: Executor,
  name: string,
  id: string,
): Promise<JobState | null> {
  const [row] = await db
    .select({ id: queueJobs.id, name: queueJobs.name, state: queueJobs.state })
    .from(queueJobs)
    .where(and(eq(queueJobs.id, id), eq(queueJobs.name, name)));
  return row ?? null;
}

/** A job as operators and tests see it, with its payload typed as `T`. */
export type QueuedJob<T = unknown> = Pick<
  QueueJob,
  | "id"
  | "name"
  | "state"
  | "retryCount"
  | "retryLimit"
  | "keepUntil"
  | "lastError"
  | "createdAt"
> & { data: T };

/** Jobs of one type (or the one with `id`), oldest first. */
export async function listJobs<T = unknown>(
  db: Executor,
  name: string,
  filter: { id?: string } = {},
): Promise<QueuedJob<T>[]> {
  const rows = await db
    .select({
      id: queueJobs.id,
      name: queueJobs.name,
      data: queueJobs.data,
      state: queueJobs.state,
      retryCount: queueJobs.retryCount,
      retryLimit: queueJobs.retryLimit,
      keepUntil: queueJobs.keepUntil,
      lastError: queueJobs.lastError,
      createdAt: queueJobs.createdAt,
    })
    .from(queueJobs)
    .where(
      and(
        eq(queueJobs.name, name),
        filter.id ? eq(queueJobs.id, filter.id) : undefined,
      ),
    )
    .orderBy(queueJobs.createdAt);
  // The payload was checked against its job type when it was queued.
  return rows as QueuedJob<T>[];
}

/**
 * Gives a job that failed for good one more try, now. Only failed jobs:
 * returns how many were put back (0 or 1).
 */
export async function retryFailed(
  db: Executor,
  name: string,
  id: string,
): Promise<number> {
  const retried = await db
    .update(queueJobs)
    .set({ state: "created", startAfter: sql`now()`, completedAt: null })
    .where(
      and(
        eq(queueJobs.id, id),
        eq(queueJobs.name, name),
        eq(queueJobs.state, "failed"),
      ),
    )
    .returning({ id: queueJobs.id });
  return retried.length;
}

/** Whether any of these job types has a job waiting to start now. */
export async function hasDueJobs(
  db: Executor,
  names: readonly string[],
): Promise<boolean> {
  if (!names.length) return false;
  const [row] = await db
    .select({ id: queueJobs.id })
    .from(queueJobs)
    .where(
      and(
        eq(queueJobs.state, "created"),
        lte(queueJobs.startAfter, sql`now()`),
        inArray(queueJobs.name, [...names]),
      ),
    )
    .limit(1);
  return row !== undefined;
}
