import {
  type Database,
  type Executor,
  lockWorkspaceMoney,
  providerEvents,
} from "@dop/db";
import type { Logger } from "@dop/logger";
import { type JobQueue, queueUsageRecount, transactionDb } from "@dop/queue";
import type { Stripe } from "@dop/stripe";
import { eq } from "drizzle-orm";
import { resolveEventDiscounts } from "../attribution/resolve-discounts.ts";
import { resolveInitialPaymentHistory } from "../commissions/resolve-initial-history.ts";
import { resolveBillingToolPayment } from "./billing-tool-payment.ts";
import { type EventHandler, handlersFor } from "./handlers.ts";
import { holdIfPaused, type IsPaused } from "./hold.ts";
import { eventOwner } from "./owner.ts";
import { type PaddleEmail, resolvePaddleEmail } from "./paddle-email.ts";

export type ProcessOutcome =
  | "processed"
  | "already_processed"
  | "missing"
  | "held";

/**
 * Processes one stored provider event (Stripe, Paddle or Polar) exactly
 * once. The event row stays locked
 * for the whole run and is marked processed in the same transaction as the
 * handler's writes, so a crash midway leaves no partial effects, and a
 * retried or duplicated job finds the event done and does nothing.
 */
export async function processStripeEvent(
  deps: {
    db: Database;
    logger: Logger;
    now?: () => Date;
    /** Overrides every provider's handlers (tests). */
    handlers?: Readonly<Record<string, EventHandler>>;
    hashIp: (ip: string) => string;
    stripeFor?: ((connectionId: string) => Promise<Stripe>) | undefined;
    /** Looks up a Paddle customer's email, which its events leave out. */
    paddleEmail?: PaddleEmail | undefined;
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
  const { db, logger, now = () => new Date() } = deps;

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
      customerEmail,
    } = await resolveEventFacts(db, eventId, deps);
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
        ? await eventOwner(tx, {
            eventId: event.id,
            provider: event.provider,
            accountId: event.providerAccountId,
            livemode: event.livemode,
            workspaceId: event.workspaceId,
          })
        : null;
      const handlers = deps.handlers ?? handlersFor(event.provider);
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
        customerEmail,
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
    logger.error({ err: error, eventId }, "provider event processing failed");
    throw error;
  }
}

const NO_FACTS = {
  resolvedPromotionCodeIds: [],
  billingToolPayment: false,
  initialPaymentHistory: undefined,
  customerEmail: undefined,
};

/**
 * What an unprocessed event's handlers need from its provider's API, asked
 * before the event's transaction so no API call holds it open.
 */
async function resolveEventFacts(
  db: Database,
  eventId: string,
  deps: {
    stripeFor?: ((connectionId: string) => Promise<Stripe>) | undefined;
    paddleEmail?: PaddleEmail | undefined;
  },
) {
  const [event] = await db
    .select()
    .from(providerEvents)
    .where(eq(providerEvents.id, eventId));
  if (!event || event.processedAt) return NO_FACTS;
  if (event.provider === "paddle") {
    return {
      ...NO_FACTS,
      customerEmail: await resolvePaddleEmail(db, event, deps.paddleEmail),
    };
  }
  if (event.provider !== "stripe") return NO_FACTS;
  const { stripeFor } = deps;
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
    customerEmail: undefined,
  };
}

/** The workspace whose account sent an event, if we know it. */
async function workspaceOfEvent(
  db: Executor,
  eventId: string,
): Promise<string | null> {
  const [event] = await db
    .select({
      provider: providerEvents.provider,
      accountId: providerEvents.providerAccountId,
      livemode: providerEvents.livemode,
      workspaceId: providerEvents.workspaceId,
    })
    .from(providerEvents)
    .where(eq(providerEvents.id, eventId));
  if (!event?.accountId) return null;
  const owner = await eventOwner(db, {
    eventId,
    provider: event.provider,
    accountId: event.accountId,
    livemode: event.livemode,
    workspaceId: event.workspaceId,
  });
  return owner?.workspaceId ?? null;
}
