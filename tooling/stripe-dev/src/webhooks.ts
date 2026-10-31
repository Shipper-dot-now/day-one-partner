import { STRIPE_API_VERSION, type Stripe } from "@dop/stripe";

/** Our own account's events: apps/worker/src/billing/events.ts. */
export const BILLING_EVENTS = [
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "customer.updated",
  "invoice.paid",
  "invoice.voided",
];

/**
 * Events from accounts that installed the app: the handlers in
 * apps/worker/src/stripe-events/handlers.ts. Never `invoice.created`:
 * Stripe holds a merchant's invoices until every endpoint answers it.
 */
export const APP_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "customer.created",
  "customer.updated",
  "customer.subscription.created",
  "invoice.paid",
  "invoice_payment.paid",
  "refund.created",
  "refund.updated",
  "refund.failed",
  "charge.dispute.funds_withdrawn",
  "charge.dispute.funds_reinstated",
  "charge.dispute.closed",
  "charge.succeeded",
  "charge.captured",
  "apps.install.deleted",
  "account.application.deauthorized",
];

type Webhook = {
  url: string;
  events: string[];
  /** Events from accounts that installed the app, not our own. */
  fromInstalls: boolean;
  description: string;
};

/**
 * The endpoint for `url`, created once. Stripe shows a signing secret only
 * when an endpoint is created, so the secret is returned then and null when
 * it already existed (its events are brought up to date).
 */
export async function ensureWebhook(
  stripe: Stripe,
  webhook: Webhook,
): Promise<{ secret: string | null }> {
  const endpoints = await stripe.webhookEndpoints
    .list({ limit: 100 })
    .autoPagingToArray({ limit: 1_000 });
  const events =
    webhook.events as Stripe.WebhookEndpointCreateParams.EnabledEvent[];
  const existing = endpoints.find(({ url }) => url === webhook.url);
  if (existing) {
    await stripe.webhookEndpoints.update(existing.id, {
      enabled_events: events,
      description: webhook.description,
    });
    return { secret: null };
  }
  const created = await stripe.webhookEndpoints.create({
    url: webhook.url,
    enabled_events: events,
    // Stored payloads must have the shape the code reads.
    api_version:
      STRIPE_API_VERSION as Stripe.WebhookEndpointCreateParams.ApiVersion,
    connect: webhook.fromInstalls,
    description: webhook.description,
  });
  return { secret: created.secret ?? null };
}
