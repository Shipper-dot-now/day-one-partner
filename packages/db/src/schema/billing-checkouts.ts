import {
  boolean,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Every time an owner asked to add a card or subscribe, refused or not:
 * the country their IP was in, as Cloudflare reported it, and the billing
 * country they gave. Kept as proof, so it isn't tied to the workspace row
 * and outlives it. Rows are only ever added.
 */
export const billingCheckouts = pgTable(
  "billing_checkouts",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: text().notNull(),
    livemode: boolean().notNull(),
    /** Null when Cloudflare couldn't tell, or the API runs elsewhere. */
    ipCountry: text(),
    billingCountry: text().notNull(),
    /** Turned away before anything was created in Stripe. */
    refused: boolean().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("billing_checkouts_workspace_idx").on(
      table.workspaceId,
      table.createdAt,
    ),
  ],
);
