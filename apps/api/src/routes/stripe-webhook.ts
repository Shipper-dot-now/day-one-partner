import { providerEvents } from "@dop/db";
import { jobs, transactionDb } from "@dop/queue";
import type { Stripe } from "@dop/stripe";
import { Hono } from "hono";
import type { AppDeps, AppEnv } from "../context.ts";

/**
 * Receives events from every account that installed our Stripe App.
 *
 * The whole job here is to never lose or double-count an event: verify the
 * signature, store the raw event, and enqueue its processing in one
 * transaction, then answer Stripe quickly. Stripe redelivers anything we
 * don't acknowledge; the unique event id turns those redeliveries into
 * no-ops. Everything slow happens later in the worker.
 */
export function stripeWebhookRoutes({ db, boss, logger, stripe }: AppDeps) {
  return new Hono<AppEnv>().post("/v1/webhooks/stripe", async (c) => {
    const signature = c.req.header("stripe-signature");
    if (!signature) return c.json({ error: "missing_signature" }, 400);

    // Verification needs the exact bytes Stripe signed, so read the raw body.
    const payload = await c.req.text();
    let event: Stripe.Event;
    try {
      event = await stripe.client.webhooks.constructEventAsync(
        payload,
        signature,
        stripe.webhookSecret,
      );
    } catch {
      logger.warn(
        { requestId: c.get("requestId") },
        "stripe webhook signature rejected",
      );
      return c.json({ error: "invalid_signature" }, 400);
    }

    const stored = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(providerEvents)
        .values({
          provider: "stripe",
          providerEventId: event.id,
          providerAccountId: event.account ?? null,
          livemode: event.livemode,
          type: event.type,
          payload: event,
        })
        .onConflictDoNothing()
        .returning({ id: providerEvents.id });
      if (row) {
        await boss.send(
          jobs.stripeEvent.name,
          { eventId: row.id },
          { db: transactionDb(tx) },
        );
      }
      return row;
    });

    logger.info(
      {
        requestId: c.get("requestId"),
        stripeEventId: event.id,
        type: event.type,
        account: event.account,
        duplicate: !stored,
      },
      "stripe event received",
    );
    return c.json({ received: true }, 200);
  });
}
