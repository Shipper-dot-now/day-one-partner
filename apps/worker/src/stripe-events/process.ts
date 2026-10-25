import {
  type Database,
  type Executor,
  lockWorkspaceMoney,
  providerEvents,
  stripeConnections,
} from "@dop/db";
import type { Logger } from "@dop/logger";
import type { Stripe } from "@dop/stripe";
import { and, eq } from "drizzle-orm";
import { resolveEventDiscounts } from "../attribution/resolve-discounts.ts";
import { resolveInitialPaymentHistory } from "../commissions/resolve-initial-history.ts";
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
    hashIp: (ip: string) => string;
    stripeFor?: ((connectionId: string) => Promise<Stripe>) | undefined;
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
    const [snapshot] = await db
      .select()
      .from(providerEvents)
      .where(eq(providerEvents.id, eventId));
    const resolvedPromotionCodeIds =
      snapshot && !snapshot.processedAt
        ? await resolveEventDiscounts({
            db,
            event: snapshot,
            stripeFor: deps.stripeFor,
          })
        : [];
    const initialPaymentHistory =
      snapshot && !snapshot.processedAt
        ? await resolveInitialPaymentHistory({
            db,
            event: snapshot,
            stripeFor: deps.stripeFor,
            resolvedPromotionCodeIds,
          })
        : undefined;
    return await db.transaction(async (tx) => {
      const [event] = await tx
        .select()
        .from(providerEvents)
        .where(eq(providerEvents.id, eventId))
        .for("update");
      if (!event) return "missing";
      if (event.processedAt) return "already_processed";

      const at = now();
      const owner = event.providerAccountId
        ? await connectionFor(tx, event.providerAccountId, event.livemode)
        : null;
      // One workspace's money changes apply one at a time (see the lock).
      if (owner?.status === "active") {
        await lockWorkspaceMoney(tx, owner.workspaceId);
      }
      await handlers[event.type]?.({
        db: tx,
        event,
        hashIp: deps.hashIp,
        resolvedPromotionCodeIds,
        initialPaymentHistory,
        // A disconnected account's events are kept, but credit nothing.
        workspaceId: owner?.status === "active" ? owner.workspaceId : null,
        now: at,
      });
      await tx
        .update(providerEvents)
        .set({
          processedAt: at,
          lastError: null,
          workspaceId: owner?.workspaceId ?? null,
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

/** The connection an account belongs (or belonged) to, if any. */
async function connectionFor(
  db: Executor,
  stripeAccountId: string,
  livemode: boolean,
) {
  const [connection] = await db
    .select({
      workspaceId: stripeConnections.workspaceId,
      status: stripeConnections.status,
    })
    .from(stripeConnections)
    .where(
      and(
        eq(stripeConnections.stripeAccountId, stripeAccountId),
        eq(stripeConnections.livemode, livemode),
      ),
    );
  return connection ?? null;
}
