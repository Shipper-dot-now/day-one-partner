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
  ],
);

export type ProviderEvent = typeof providerEvents.$inferSelect;
