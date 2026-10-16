import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";

/**
 * A workspace's Stripe account, connected through our Stripe App's OAuth
 * flow. Tokens are encrypted by the application before they reach this
 * table. One Stripe account belongs to at most one workspace per mode, so
 * every incoming event maps to exactly one tenant.
 */
export const stripeConnections = pgTable(
  "stripe_connections",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    stripeAccountId: text().notNull(),
    livemode: boolean().notNull(),
    status: text({ enum: ["active", "revoked"] })
      .notNull()
      .default("active"),
    accessTokenCiphertext: text().notNull(),
    accessTokenExpiresAt: timestamp({ withTimezone: true }).notNull(),
    refreshTokenCiphertext: text().notNull(),
    connectedByUserId: text().references(() => user.id, {
      onDelete: "set null",
    }),
    connectedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp({ withTimezone: true }),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("stripe_connections_workspace_mode_key").on(
      table.workspaceId,
      table.livemode,
    ),
    uniqueIndex("stripe_connections_account_mode_key").on(
      table.stripeAccountId,
      table.livemode,
    ),
    index("stripe_connections_workspace_idx").on(table.workspaceId),
  ],
);

export type StripeConnection = typeof stripeConnections.$inferSelect;
