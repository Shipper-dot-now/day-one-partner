import { maskSlackUrl, WEBHOOK_EVENT_TYPES, WEBHOOK_URL_MAX } from "@dop/core";
import type { WebhookDelivery, WebhookEndpoint } from "@dop/db";
import { z } from "@hono/zod-openapi";

const EventTypes = z
  .array(z.enum(WEBHOOK_EVENT_TYPES))
  .max(WEBHOOK_EVENT_TYPES.length)
  .openapi({ description: "The events it gets; empty for every event" });

// Checked in full by webhookUrlProblems, which explains what's wrong (422).
const Url = z.string().trim().min(1).max(WEBHOOK_URL_MAX);
const Description = z.string().trim().max(200);
const Kind = z.enum(["webhook", "slack"]).openapi({
  description:
    "webhook: signed JSON to your own code (or Zapier). slack: a Slack incoming webhook address, sent each event as a short message (docs/slack.md)",
});

export const WebhookEndpointJson = z
  .object({
    id: z.uuid(),
    kind: Kind,
    /** A Slack address ends in `…` instead of its secret last part. */
    url: z.string(),
    description: z.string().nullable(),
    eventTypes: EventTypes,
    enabled: z.boolean(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi("WebhookEndpoint");

export const NewWebhookEndpointJson = z
  .object({
    url: Url,
    /** webhook unless given. */
    kind: Kind.optional(),
    description: Description.optional(),
    /** Every event when left out. */
    eventTypes: EventTypes.optional(),
    /** On unless false. */
    enabled: z.boolean().optional(),
  })
  .openapi("NewWebhookEndpoint");

export const WebhookEndpointChangesJson = z
  .object({
    url: Url.optional(),
    description: Description.nullable().optional(),
    eventTypes: EventTypes.optional(),
    enabled: z.boolean().optional(),
  })
  .openapi("WebhookEndpointChanges");

export const WebhookSecretJson = z
  .object({
    /** The signing secret, shown this once: `whsec_` and base64. */
    secret: z.string(),
  })
  .openapi("WebhookSecret");

export const CreatedWebhookEndpointJson = z
  .object({ endpoint: WebhookEndpointJson, secret: z.string() })
  .openapi("CreatedWebhookEndpoint");

export const WebhookDeliveryJson = z
  .object({
    /** Also the `webhook-id` header and the body's id. */
    id: z.uuid(),
    eventType: z.string(),
    livemode: z.boolean(),
    status: z.enum(["pending", "delivered", "failed"]),
    attempts: z.int().nonnegative(),
    lastStatusCode: z.int().nullable(),
    lastError: z.string().nullable(),
    nextAttemptAt: z.iso.datetime().nullable(),
    deliveredAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    /** The body as sent. */
    payload: z.record(z.string(), z.unknown()),
  })
  .openapi("WebhookDelivery");

/** Blank descriptions are stored as none. */
export const descriptionOf = (value: string | null | undefined) =>
  value ? value : null;

export function endpointToJson(
  endpoint: WebhookEndpoint,
): z.infer<typeof WebhookEndpointJson> {
  return {
    id: endpoint.id,
    kind: endpoint.kind,
    url: endpoint.kind === "slack" ? maskSlackUrl(endpoint.url) : endpoint.url,
    description: endpoint.description,
    eventTypes: endpoint.eventTypes.filter(
      (type): type is (typeof WEBHOOK_EVENT_TYPES)[number] =>
        (WEBHOOK_EVENT_TYPES as readonly string[]).includes(type),
    ),
    enabled: endpoint.enabled,
    createdAt: endpoint.createdAt.toISOString(),
    updatedAt: endpoint.updatedAt.toISOString(),
  };
}

export function deliveryToJson(
  delivery: WebhookDelivery,
): z.infer<typeof WebhookDeliveryJson> {
  return {
    id: delivery.id,
    eventType: delivery.eventType,
    livemode: delivery.livemode,
    status: delivery.status,
    attempts: delivery.attempts,
    lastStatusCode: delivery.lastStatusCode,
    lastError: delivery.lastError,
    nextAttemptAt: delivery.nextAttemptAt?.toISOString() ?? null,
    deliveredAt: delivery.deliveredAt?.toISOString() ?? null,
    createdAt: delivery.createdAt.toISOString(),
    payload: delivery.payload as Record<string, unknown>,
  };
}
