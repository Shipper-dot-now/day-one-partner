import { type CronSchedule, cronMatches, parseCron } from "@dop/core";
import { type Executor, queueJobs, queueScheduleRuns } from "@dop/db";
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { definitionOf } from "./definitions.ts";
import { failJob, insertJob } from "./store.ts";

/**
 * Keeps the queue healthy, wherever the worker runs:
 * - a run whose lease lapsed (its worker crashed or it overran) counts as a
 *   failed try, so it's retried or failed like any other;
 * - a waiting job past its `keepUntil` is cancelled unrun;
 * - finished jobs are deleted once kept long enough.
 */
export async function maintainQueue(
  db: Executor,
): Promise<{ expired: number; cancelled: number; deleted: number }> {
  const lapsed = await db
    .select({
      id: queueJobs.id,
      name: queueJobs.name,
      runId: queueJobs.runId,
    })
    .from(queueJobs)
    .where(
      and(eq(queueJobs.state, "active"), lt(queueJobs.lockedUntil, sql`now()`)),
    );
  for (const claim of lapsed) {
    await failJob(db, claim, "The run stopped reporting in before it finished");
  }
  const cancelled = await db
    .update(queueJobs)
    .set({ state: "cancelled", completedAt: sql`now()` })
    .where(
      and(eq(queueJobs.state, "created"), lt(queueJobs.keepUntil, sql`now()`)),
    )
    .returning({ id: queueJobs.id });
  const deleted = await db
    .delete(queueJobs)
    .where(
      and(
        inArray(queueJobs.state, ["completed", "failed", "cancelled"]),
        lt(
          queueJobs.completedAt,
          sql`now() - make_interval(secs => ${queueJobs.deleteAfterSeconds})`,
        ),
      ),
    )
    .returning({ id: queueJobs.id });
  await db
    .delete(queueScheduleRuns)
    .where(lt(queueScheduleRuns.minute, sql`now() - interval '2 days'`));
  return {
    expired: lapsed.length,
    cancelled: cancelled.length,
    deleted: deleted.length,
  };
}

export type Schedule = { name: string; cron: CronSchedule };

/** A job type to run on a cron schedule (UTC); checked when it's set up. */
export function schedule(name: string, cron: string): Schedule {
  definitionOf(name);
  return { name, cron: parseCron(cron) };
}

/** The start of the minute `at` falls in. */
const minuteOf = (at: Date) =>
  new Date(Math.floor(at.getTime() / 60_000) * 60_000);

/** The schedules due in the minute `at` falls in; no database needed. */
export const dueSchedules = (schedules: readonly Schedule[], at: Date) =>
  schedules.filter(({ cron }) => cronMatches(cron, minuteOf(at)));

/**
 * Queues each schedule due in the minute `at` falls in. Every worker (or
 * cron trigger) may call this; the first to claim a schedule's minute
 * queues it, so a minute fires once however many call. Returns what fired.
 */
export async function fireSchedules(
  db: Executor,
  schedules: readonly Schedule[],
  at: Date,
): Promise<string[]> {
  const minute = minuteOf(at);
  const fired: string[] = [];
  for (const { name } of dueSchedules(schedules, at)) {
    // Claimed and queued together: a failure in between can't lose the run.
    const queued = await db.transaction(async (tx) => {
      const [claimed] = await tx
        .insert(queueScheduleRuns)
        .values({ name, minute })
        .onConflictDoNothing()
        .returning({ name: queueScheduleRuns.name });
      if (!claimed) return false;
      // An exclusive job still running from last time refuses this one.
      return (await insertJob(tx, name, {})) !== null;
    });
    if (queued) fired.push(name);
  }
  return fired;
}
