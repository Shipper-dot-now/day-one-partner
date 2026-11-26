import { type Database, providerEvents } from "@dop/db";
import type { Logger } from "@dop/logger";
import { type JobQueue, jobs } from "@dop/queue";
import { and, asc, gt, inArray, isNull, lt } from "drizzle-orm";

const HOUR_MS = 60 * 60 * 1000;
/** A job retries for about a day; older unprocessed events are stuck. */
const STUCK_AFTER_MS = 26 * HOUR_MS;
/** Past this, an event is too old to be worth another try by itself. */
const GIVE_UP_AFTER_MS = 30 * 24 * HOUR_MS;
const PER_RUN = 500;

/**
 * Gives events that ran out of retries another day of tries, every day for
 * a month, and says so loudly. A failed event can mean a lost referral or
 * commission; once the cause is fixed and deployed, these pick it up with
 * nobody having to find them. Processing is idempotent, so a duplicate job
 * does nothing.
 */
export async function requeueStuckEvents(
  deps: { db: Database; boss: JobQueue; logger: Logger },
  now: Date,
): Promise<{ requeued: number }> {
  const stuck = await deps.db
    .select({ id: providerEvents.id, provider: providerEvents.provider })
    .from(providerEvents)
    .where(
      and(
        inArray(providerEvents.provider, [
          "stripe",
          "stripe_billing",
          "paddle",
          "polar",
        ]),
        isNull(providerEvents.processedAt),
        // Held for a workspace that hasn't paid: waiting, not stuck.
        isNull(providerEvents.heldAt),
        lt(providerEvents.receivedAt, new Date(now.getTime() - STUCK_AFTER_MS)),
        gt(
          providerEvents.receivedAt,
          new Date(now.getTime() - GIVE_UP_AFTER_MS),
        ),
      ),
    )
    .orderBy(asc(providerEvents.receivedAt))
    .limit(PER_RUN);
  for (const { id, provider } of stuck) {
    const queue =
      provider === "stripe_billing" ? jobs.billingEvent : jobs.stripeEvent;
    await deps.boss.send(queue.name, { eventId: id });
  }
  if (stuck.length > 0) {
    deps.logger.error(
      { requeued: stuck.length, eventIds: stuck.slice(0, 20).map((e) => e.id) },
      "provider events still unprocessed after a day of retries; requeued",
    );
  }
  return { requeued: stuck.length };
}
