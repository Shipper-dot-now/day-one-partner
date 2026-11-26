import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";

/** Payment providers connected with a pasted API key, besides Stripe. */
export const PAYMENT_PROVIDERS = ["paddle", "polar"] as const;
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];

/** Every provider a sale can come from. */
export const SALE_PROVIDERS = ["stripe", ...PAYMENT_PROVIDERS] as const;
export type SaleProvider = (typeof SALE_PROVIDERS)[number];

/**
 * A workspace's Paddle or Polar account (Stripe has stripe_connections),
 * connected with an API key the company pasted in. Connecting creates our
 * webhook in their account; its signing secret and the key are encrypted
 * by the application before they reach this table. An account belongs to
 * at most one workspace per mode while connected, so every event maps to
 * exactly one tenant.
 */
export const providerConnections = pgTable(
  "provider_connections",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    provider: text({ enum: PAYMENT_PROVIDERS }).notNull(),
    /** Paddle's seller id (slr_…) or Polar's organization id. */
    accountId: text().notNull(),
    /** The account's name, as the provider gives it. */
    accountName: text(),
    /** Live keys connect live accounts; sandbox keys, test ones. */
    livemode: boolean().notNull(),
    status: text({ enum: ["active", "revoked"] })
      .notNull()
      .default("active"),
    /** Why a revoked connection ended; null while active. */
    revocationReason: text({ enum: ["disconnected", "key_rejected"] }),
    apiKeyCiphertext: text(),
    /** Our webhook in their account: Paddle's ntfset_… or Polar's endpoint id. */
    webhookId: text(),
    webhookSecretCiphertext: text(),
    /** Catch-up has read everything the provider recorded before this. */
    syncedThrough: timestamp({ withTimezone: true }),
    syncedAt: timestamp({ withTimezone: true }),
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
    uniqueIndex("provider_connections_workspace_key").on(
      table.workspaceId,
      table.provider,
      table.livemode,
    ),
    // An account is live in one workspace at a time; once disconnected
    // there, another workspace can connect it.
    uniqueIndex("provider_connections_account_key")
      .on(table.provider, table.accountId, table.livemode)
      .where(sql`${table.status} = 'active'`),
    index("provider_connections_active_idx")
      .on(table.syncedAt)
      .where(sql`${table.status} = 'active'`),
    // An active connection carries its key and webhook; a revoked one
    // carries no credentials, so ending a connection always deletes them.
    check(
      "provider_connections_credentials_check",
      sql`(${table.status} = 'revoked'
            and ${table.revocationReason} is not null
            and ${table.apiKeyCiphertext} is null
            and ${table.webhookSecretCiphertext} is null)
        or (${table.status} = 'active'
            and ${table.revocationReason} is null
            and ${table.apiKeyCiphertext} is not null
            and ${table.webhookId} is not null
            and ${table.webhookSecretCiphertext} is not null)`,
    ),
  ],
);

export type ProviderConnection = typeof providerConnections.$inferSelect;
