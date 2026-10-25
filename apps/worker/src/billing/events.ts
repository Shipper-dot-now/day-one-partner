import {
  type Database,
  type Executor,
  providerEvents,
  workspaceBilling,
} from "@dop/db";
import type { Logger } from "@dop/logger";
import { readBillingCheckout, readBillingSubscription } from "@dop/stripe";
import { and, eq, isNull, lte, or } from "drizzle-orm";
import { z } from "zod";

const Envelope = z.object({
  type: z.string(),
  livemode: z.boolean(),
  created: z.number().int(),
  data: z.object({ object: z.unknown() }),
});
type Envelope = z.infer<typeof Envelope>;

const SUBSCRIPTION_EVENTS = new Set([
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
]);

/**
 * Applies one event from our own Stripe account, exactly once: the event
 * row stays locked and is marked processed in the same transaction as the
 * change. Subscription events only move a workspace's state forward, so
 * one delivered late can't undo a newer one.
 */
export async function processBillingEvent(
  deps: { db: Database; logger: Logger },
  eventId: string,
): Promise<"processed" | "already_processed" | "missing"> {
  const { db } = deps;
  try {
    return await db.transaction(async (tx) => {
      const [stored] = await tx
        .select()
        .from(providerEvents)
        .where(
          and(
            eq(providerEvents.id, eventId),
            eq(providerEvents.provider, "stripe_billing"),
          ),
        )
        .for("update");
      if (!stored) return "missing";
      if (stored.processedAt) return "already_processed";
      await apply(tx, Envelope.parse(stored.payload), deps.logger);
      await tx
        .update(providerEvents)
        .set({ processedAt: new Date(), lastError: null })
        .where(eq(providerEvents.id, eventId));
      return "processed";
    });
  } catch (error) {
    await db
      .update(providerEvents)
      .set({
        lastError: error instanceof Error ? error.message : String(error),
      })
      .where(eq(providerEvents.id, eventId));
    deps.logger.error({ err: error, eventId }, "billing event failed");
    throw error;
  }
}

async function apply(
  tx: Executor,
  event: Envelope,
  logger: Logger,
): Promise<void> {
  if (event.type === "checkout.session.completed") {
    const checkout = readBillingCheckout(event.data.object);
    if (!checkout) return;
    await tx
      .update(workspaceBilling)
      .set({ stripeSubscriptionId: checkout.subscriptionId })
      .where(
        and(
          eq(workspaceBilling.workspaceId, checkout.workspaceId),
          eq(workspaceBilling.livemode, event.livemode),
          eq(workspaceBilling.stripeCustomerId, checkout.customerId),
          isNull(workspaceBilling.stripeSubscriptionId),
        ),
      );
    return;
  }
  if (!SUBSCRIPTION_EVENTS.has(event.type)) return;
  const subscription = readBillingSubscription(event.data.object);
  const at = new Date(event.created * 1000);
  await flagSecondSubscription(tx, event.livemode, subscription, logger);
  await tx
    .update(workspaceBilling)
    .set({
      stripeSubscriptionId: subscription.subscriptionId,
      subscriptionStatus: subscription.status,
      currentPeriodEnd: subscription.currentPeriodEnd,
      // An event without its items says nothing about the price.
      ...(subscription.priceId && { stripePriceId: subscription.priceId }),
      subscriptionEventAt: at,
    })
    .where(
      and(
        eq(workspaceBilling.stripeCustomerId, subscription.customerId),
        eq(workspaceBilling.livemode, event.livemode),
        or(
          isNull(workspaceBilling.subscriptionEventAt),
          lte(workspaceBilling.subscriptionEventAt, at),
        ),
      ),
    );
}

const LIVE_STATES = new Set(["active", "past_due", "trialing", "unpaid"]);

/**
 * Two checkouts opened side by side can both complete, leaving a workspace
 * with two subscriptions. We follow one; the other would keep charging
 * unseen, so it's reported for staff to cancel and refund in Stripe.
 */
async function flagSecondSubscription(
  tx: Executor,
  livemode: boolean,
  subscription: ReturnType<typeof readBillingSubscription>,
  logger: Logger,
): Promise<void> {
  if (!LIVE_STATES.has(subscription.status)) return;
  const [row] = await tx
    .select()
    .from(workspaceBilling)
    .where(
      and(
        eq(workspaceBilling.stripeCustomerId, subscription.customerId),
        eq(workspaceBilling.livemode, livemode),
      ),
    );
  if (
    row?.stripeSubscriptionId &&
    row.stripeSubscriptionId !== subscription.subscriptionId &&
    LIVE_STATES.has(row.subscriptionStatus ?? "")
  ) {
    logger.error(
      {
        workspaceId: row.workspaceId,
        followed: row.stripeSubscriptionId,
        second: subscription.subscriptionId,
      },
      "workspace has a second live subscription: cancel and refund one in Stripe",
    );
  }
}
