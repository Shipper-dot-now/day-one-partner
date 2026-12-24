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
    /**
     * stripe: our App's connected accounts; stripe_billing: our own account;
     * paddle and polar: accounts connected with an API key.
     */
    provider: text({
      enum: ["stripe", "stripe_billing", "paddle", "polar"],
    }).notNull(),
    providerEventId: text().notNull(),
    /**
     * The connected account the event belongs to (Stripe account, Paddle
     * seller or Polar organization); null for our own account.
     */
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
    /** Match a later signup without storing a Paddle customer's address. */
    unmatchedEmailHash: text(),
    /**
     * Set while the event's workspace has tracking paused for not paying:
     * it's kept unprocessed, and processed in order once the workspace pays.
     */
    heldAt: timestamp({ withTimezone: true }),
    /** Last held replay attempt. After processing, retained until the fee check succeeds. */
    resumeAttemptedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    // Stripe event ids are unique across Stripe, and a connected account's
    // events reach us once whichever workspace they end up crediting.
    uniqueIndex("provider_events_provider_event_key")
      .on(table.provider, table.providerEventId)
      .where(sql`${table.provider} in ('stripe', 'stripe_billing')`),
    // Paddle and Polar events arrive through one workspace's connection, so
    // a repeat is only a repeat within that workspace: another workspace
    // can never claim an event id first and have the real one dropped.
    uniqueIndex("provider_events_workspace_event_key")
      .on(table.provider, table.workspaceId, table.providerEventId)
      .where(sql`${table.provider} in ('paddle', 'polar')`),
    index("provider_events_unprocessed_idx")
      .on(table.receivedAt)
      .where(sql`${table.processedAt} is null`),
    index("provider_events_unmatched_email_idx")
      .on(
        table.workspaceId,
        table.livemode,
        table.unmatchedEmailHash,
        table.receivedAt,
      )
      .where(sql`${table.unmatchedEmailHash} is not null`),
    index("provider_events_workspace_idx").on(table.workspaceId),
    index("provider_events_held_idx")
      .on(table.providerAccountId, table.receivedAt)
      .where(sql`${table.heldAt} is not null and ${table.processedAt} is null`),
    index("provider_events_resume_idx")
      .on(table.providerAccountId, table.receivedAt)
      .where(sql`${table.resumeAttemptedAt} is not null`),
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
    // The same lookups for Paddle and Polar, whose events name the
    // customer, and the payment (a Paddle transaction or Polar order) a
    // refund or adjustment concerns, as data.customer_id and
    // data.transaction_id or data.order_id.
    index("provider_events_provider_customer_idx")
      .on(
        table.workspaceId,
        table.type,
        sql`(${table.payload} -> 'data' ->> 'customer_id')`,
      )
      .where(
        sql`${table.workspaceId} is not null and ${table.provider} in ('paddle', 'polar')`,
      ),
    index("provider_events_provider_payment_idx")
      .on(
        table.workspaceId,
        sql`(coalesce(${table.payload} -> 'data' ->> 'transaction_id', ${table.payload} -> 'data' ->> 'order_id'))`,
      )
      .where(
        sql`${table.workspaceId} is not null and ${table.provider} in ('paddle', 'polar')`,
      ),
  ],
);

export type ProviderEvent = typeof providerEvents.$inferSelect;
