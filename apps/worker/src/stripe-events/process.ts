import {
  type Database,
  type Executor,
  lockWorkspaceMoney,
  providerEvents,
  stripeConnections,
} from "@dop/db";
import type { Logger } from "@dop/logger";
import { type JobQueue, queueUsageRecount, transactionDb } from "@dop/queue";
import type { Stripe } from "@dop/stripe";
import { and, desc, eq, sql } from "drizzle-orm";
import { resolveEventDiscounts } from "../attribution/resolve-discounts.ts";
import { resolveInitialPaymentHistory } from "../commissions/resolve-initial-history.ts";
import { resolveBillingToolPayment } from "./billing-tool-payment.ts";
import { type EventHandler, stripeEventHandlers } from "./handlers.ts";
import { holdIfPaused, type IsPaused } from "./hold.ts";

export type ProcessOutcome =
  | "processed"
  | "already_processed"
  | "missing"
  | "held";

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
    /** Queues a usage recount for billing; without it, none is queued. */
    boss?: JobQueue;
    /**
     * Whether a workspace's tracking is paused for not paying: its events
     * are held until it pays. Without it, nothing is held.
     */
    paused?: IsPaused | undefined;
  },
  eventId: string,
): Promise<ProcessOutcome> {
  const {
    db,
    logger,
    now = () => new Date(),
    handlers = stripeEventHandlers,
  } = deps;

  if (
    deps.paused &&
    (await holdIfPaused(db, { eventId, paused: deps.paused, now: now() }))
  ) {
    return "held";
  }
  try {
    const {
      resolvedPromotionCodeIds,
      billingToolPayment,
      initialPaymentHistory,
    } = await resolveEventFacts(db, eventId, deps.stripeFor);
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
        ? await connectionFor(tx, {
            eventId: event.id,
            accountId: event.providerAccountId,
            livemode: event.livemode,
          })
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
        billingToolPayment,
        // A disconnected account's events are kept, but credit nothing.
        workspaceId: owner?.status === "active" ? owner.workspaceId : null,
        now: at,
      });
      // Payments, refunds and disputes change what the workspace is billed
      // on: measure it again soon, queued with the change itself.
      if (owner?.status === "active" && handlers[event.type] && deps.boss) {
        await queueUsageRecount(deps.boss, owner.workspaceId, {
          db: transactionDb(tx),
        });
      }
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
    // The workspace is recorded too, so its "Check my setup" counts it.
    const workspaceId = await workspaceOfEvent(db, eventId).catch(() => null);
    await db
      .update(providerEvents)
      .set({
        lastError: error instanceof Error ? error.message : String(error),
        ...(workspaceId && { workspaceId }),
      })
      .where(eq(providerEvents.id, eventId));
    logger.error({ err: error, eventId }, "stripe event processing failed");
    throw error;
  }
}

/**
 * What an unprocessed event's handlers need from Stripe, asked before the
 * event's transaction so no Stripe call holds it open.
 */
async function resolveEventFacts(
  db: Database,
  eventId: string,
  stripeFor: ((connectionId: string) => Promise<Stripe>) | undefined,
) {
  const [event] = await db
    .select()
    .from(providerEvents)
    .where(eq(providerEvents.id, eventId));
  if (!event || event.processedAt)
    return {
      resolvedPromotionCodeIds: [],
      billingToolPayment: false,
      initialPaymentHistory: undefined,
    };
  const resolvedPromotionCodeIds = await resolveEventDiscounts({
    db,
    event,
    stripeFor,
  });
  const billingToolPayment = await resolveBillingToolPayment({
    db,
    event,
    stripeFor,
  });
  const initialPaymentHistory = await resolveInitialPaymentHistory({
    db,
    event,
    stripeFor,
    resolvedPromotionCodeIds,
    billingToolPayment,
  });
  return {
    resolvedPromotionCodeIds,
    billingToolPayment,
    initialPaymentHistory,
  };
}

/** The workspace whose Stripe account sent an event, if we know it. */
async function workspaceOfEvent(
  db: Executor,
  eventId: string,
): Promise<string | null> {
  const [event] = await db
    .select({
      accountId: providerEvents.providerAccountId,
      livemode: providerEvents.livemode,
    })
    .from(providerEvents)
    .where(eq(providerEvents.id, eventId));
  if (!event?.accountId) return null;
  const owner = await connectionFor(db, {
    eventId,
    accountId: event.accountId,
    livemode: event.livemode,
  });
  return owner?.workspaceId ?? null;
}

/**
 * The connection an event belongs to: the one that was connected when it
 * arrived. An account disconnected in one workspace and connected in
 * another leaves events the first received still unprocessed with the first
 * (now revoked, so they credit nothing), not with the second.
 */
async function connectionFor(
  db: Executor,
  event: { eventId: string; accountId: string; livemode: boolean },
) {
  const [connection] = await db
    .select({
      workspaceId: stripeConnections.workspaceId,
      status: stripeConnections.status,
    })
    .from(stripeConnections)
    .where(
      and(
        eq(stripeConnections.stripeAccountId, event.accountId),
        eq(stripeConnections.livemode, event.livemode),
      ),
    )
    .orderBy(
      desc(
        // The stored time, to the microsecond: a JS Date would round it.
        sql`${stripeConnections.connectedAt} <= (select ${providerEvents.receivedAt} from ${providerEvents} where ${providerEvents.id} = ${event.eventId})`,
      ),
      desc(stripeConnections.connectedAt),
    )
    .limit(1);
  return connection ?? null;
}
