import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";

/**
 * Where a company wants to hear about its program: an HTTPS address that
 * gets a signed JSON request for each event it subscribed to (see
 * docs/webhooks.md), or a Slack channel that gets a message (docs/slack.md). The signing secret is encrypted by the application
 * before it reaches this table, and shown only when created or rolled.
 */
export const webhookEndpoints = pgTable(
  "webhook_endpoints",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    url: text().notNull(),
    /**
     * webhook: signed JSON for the company's own code (or Zapier). slack: a
     * Slack incoming webhook, sent each event as a short message.
     */
    kind: text({ enum: ["webhook", "slack"] })
      .notNull()
      .default("webhook"),
    description: text(),
    /** The event types it gets; empty means every type. */
    eventTypes: text().array().notNull().default(sql`'{}'::text[]`),
    secretCiphertext: text().notNull(),
    enabled: boolean().notNull().default(true),
    createdByUserId: text().references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [index("webhook_endpoints_workspace_idx").on(table.workspaceId)],
);

/**
 * One event sent to one endpoint, and how sending it went. Its id is the
 * `webhook-id` header and the body's `id`, the same on every retry, so
 * the receiver can drop repeats. The body is kept as sent; response
 * bodies never are.
 */
export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: uuid().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    endpointId: uuid()
      .notNull()
      .references(() => webhookEndpoints.id, { onDelete: "cascade" }),
    eventType: text().notNull(),
    livemode: boolean().notNull(),
    payload: jsonb().notNull(),
    attempts: integer().notNull().default(0),
    status: text({ enum: ["pending", "delivered", "failed"] })
      .notNull()
      .default("pending"),
    lastStatusCode: integer(),
    /** A short reason for the last failed try; never the response body. */
    lastError: text(),
    nextAttemptAt: timestamp({ withTimezone: true }),
    deliveredAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("webhook_deliveries_endpoint_idx").on(
      table.endpointId,
      table.createdAt,
    ),
    index("webhook_deliveries_workspace_idx").on(table.workspaceId),
    check(
      "webhook_deliveries_delivered_check",
      sql`(${table.status} = 'delivered') = (${table.deliveredAt} is not null)`,
    ),
  ],
);

export type WebhookEndpoint = typeof webhookEndpoints.$inferSelect;
export type WebhookDelivery = typeof webhookDeliveries.$inferSelect;
