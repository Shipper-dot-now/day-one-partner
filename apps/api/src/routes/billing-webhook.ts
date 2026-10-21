import { recordBillingEvent, type Stripe } from "@dop/stripe";
import { Hono } from "hono";
import type { AppDeps, AppEnv } from "../context.ts";

/**
 * Receives events from our own Stripe account about workspaces'
 * subscriptions to us. Like the Connect webhook: verify, store raw and
 * queue in one transaction, answer fast; the worker applies them.
 */
export function billingWebhookRoutes({
  db,
  boss,
  logger,
  stripe,
  billing,
}: AppDeps) {
  return new Hono<AppEnv>().post("/v1/webhooks/billing", async (c) => {
    if (!billing) return c.json({ error: "billing_off" }, 404);
    const signature = c.req.header("stripe-signature");
    if (!signature) return c.json({ error: "missing_signature" }, 400);
    const payload = await c.req.text();
    let event: Stripe.Event;
    try {
      event = await stripe.client.webhooks.constructEventAsync(
        payload,
        signature,
        billing.webhookSecret,
      );
    } catch {
      logger.warn(
        { requestId: c.get("requestId") },
        "billing webhook signature rejected",
      );
      return c.json({ error: "invalid_signature" }, 400);
    }
    // Connect events for installed accounts belong to the other endpoint.
    if (event.account) return c.json({ error: "connect_event" }, 400);
    const stored = await db.transaction((tx) =>
      recordBillingEvent(tx, { boss, event }),
    );
    logger.info(
      {
        requestId: c.get("requestId"),
        stripeEventId: event.id,
        type: event.type,
        duplicate: !stored,
      },
      "billing event received",
    );
    return c.json({ received: true }, 200);
  });
}
