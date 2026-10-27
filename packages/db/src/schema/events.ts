import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization } from "./auth.ts";

/**
 * Every event a billing provider sends, stored exactly as received before
 * anything acts on it. The unique key makes ingestion idempotent (providers
 * retry deliveries), and the raw payload lets any number be recomputed or
 * audited later.
 */
export const providerEvents = pgTable(
  "provider_events",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    /** stripe: our App's connected accounts; stripe_billing: our own account. */
    provider: text({ enum: ["stripe", "stripe_billing"] }).notNull(),
    providerEventId: text().notNull(),
    /** The connected account the event belongs to; null for our own account. */
    providerAccountId: text(),
    livemode: boolean().notNull(),
    type: text().notNull(),
    payload: jsonb().notNull(),
    /** Resolved from providerAccountId when the event is processed. */
    workspaceId: text().references(() => organization.id, {
      onDelete: "set null",
    }),
    receivedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp({ withTimezone: true }),
    lastError: text(),
    /**
     * Set while the event's workspace has tracking paused for not paying:
     * it's kept unprocessed, and processed in order once the workspace pays.
     */
    heldAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    uniqueIndex("provider_events_provider_event_key").on(
      table.provider,
      table.providerEventId,
    ),
    index("provider_events_unprocessed_idx")
      .on(table.receivedAt)
      .where(sql`${table.processedAt} is null`),
    index("provider_events_workspace_idx").on(table.workspaceId),
    index("provider_events_held_idx")
      .on(table.providerAccountId, table.receivedAt)
      .where(sql`${table.heldAt} is not null and ${table.processedAt} is null`),
    // A customer's or payment's earlier events, found when a referral or a
    // refund arrives late (see commissions/handlers.ts in the worker):
    // without these, each lookup reads the workspace's whole history.
    index("provider_events_customer_idx")
      .on(
        table.workspaceId,
        table.type,
        sql`(${table.payload} -> 'data' -> 'object' ->> 'customer')`,
      )
      .where(sql`${table.workspaceId} is not null`),
    index("provider_events_payment_intent_idx")
      .on(
        table.workspaceId,
        sql`(${table.payload} -> 'data' -> 'object' ->> 'payment_intent')`,
      )
      .where(sql`${table.workspaceId} is not null`),
  ],
);

export type ProviderEvent = typeof providerEvents.$inferSelect;
