import {
  type Database,
  type Executor,
  providerEvents,
  stripeConnections,
} from "@dop/db";
import type { Logger } from "@dop/logger";
import { and, eq } from "drizzle-orm";
import { type EventHandler, stripeEventHandlers } from "./handlers.ts";

export type ProcessOutcome = "processed" | "already_processed" | "missing";

/**
 * Processes one stored Stripe event exactly once. The event row stays locked
 * for the whole run and is marked processed in the same transaction as the
 * handler's writes, so a crash midway leaves no partial effects, and a
 * retried or duplicated job finds the event done and does nothing.
 */
export async function processStripeEvent(
  deps: {
    db: Database;
    logger: Logger;
    now?: () => Date;
    handlers?: Readonly<Record<string, EventHandler>>;
  },
  eventId: string,
): Promise<ProcessOutcome> {
  const {
    db,
    logger,
    now = () => new Date(),
    handlers = stripeEventHandlers,
  } = deps;

  try {
    return await db.transaction(async (tx) => {
      const [event] = await tx
        .select()
        .from(providerEvents)
        .where(eq(providerEvents.id, eventId))
        .for("update");
      if (!event) return "missing";
      if (event.processedAt) return "already_processed";

      const at = now();
      await handlers[event.type]?.({ db: tx, event, now: at });
      await tx
        .update(providerEvents)
        .set({
          processedAt: at,
          lastError: null,
          workspaceId: event.providerAccountId
            ? await workspaceFor(tx, event.providerAccountId, event.livemode)
            : null,
        })
        .where(eq(providerEvents.id, eventId));
      return "processed";
    });
  } catch (error) {
    // Kept for whoever investigates; the queue retries the job with backoff.
    await db
      .update(providerEvents)
      .set({
        lastError: error instanceof Error ? error.message : String(error),
      })
      .where(eq(providerEvents.id, eventId));
    logger.error({ err: error, eventId }, "stripe event processing failed");
    throw error;
  }
}

/** The workspace an account is (or was) connected to, if any. */
async function workspaceFor(
  db: Executor,
  stripeAccountId: string,
  livemode: boolean,
): Promise<string | null> {
  const [connection] = await db
    .select({ workspaceId: stripeConnections.workspaceId })
    .from(stripeConnections)
    .where(
      and(
        eq(stripeConnections.stripeAccountId, stripeAccountId),
        eq(stripeConnections.livemode, livemode),
      ),
    );
  return connection?.workspaceId ?? null;
}
