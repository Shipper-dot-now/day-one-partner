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

/**
 * A workspace's Stripe account, connected either through our Stripe App's
 * OAuth flow (events arrive by webhook) or with a read-only restricted key
 * the company pasted in (the worker fetches events). Credentials are
 * encrypted by the application before they reach this table. One Stripe
 * account belongs to at most one workspace per mode, so every event maps to
 * exactly one tenant.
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
    method: text({ enum: ["app", "restricted_key"] })
      .notNull()
      .default("app"),
    status: text({ enum: ["active", "revoked"] })
      .notNull()
      .default("active"),
    /** Why a revoked connection ended; null while active. */
    revocationReason: text({
      enum: ["disconnected", "uninstalled", "key_rejected", "token_rejected"],
    }),
    // Stripe App installs.
    accessTokenCiphertext: text(),
    accessTokenExpiresAt: timestamp({ withTimezone: true }),
    refreshTokenCiphertext: text(),
    // Restricted-key connections.
    apiKeyCiphertext: text(),
    /** The newest Stripe event fetched so far; the next fetch starts after it. */
    eventsCursor: text(),
    eventsSyncedAt: timestamp({ withTimezone: true }),
    /** When this key connection is next fetched (see worker stripe-sync). */
    eventsNextSyncAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** When a fetch last found new events; null until one has. */
    eventsActiveAt: timestamp({ withTimezone: true }),
    /** Oldest event inspected during bounded backward recovery discovery. */
    eventsRecoveryCursor: text(),
    /** Discovery reached the oldest eligible event; ingestion starts there. */
    eventsRecoveryReady: boolean().notNull().default(false),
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
    // An account is live in one workspace at a time; once disconnected
    // there, another workspace can connect it.
    uniqueIndex("stripe_connections_account_mode_key")
      .on(table.stripeAccountId, table.livemode)
      .where(sql`${table.status} = 'active'`),
    index("stripe_connections_workspace_idx").on(table.workspaceId),
    // An active connection carries its method's credentials and only those;
    // a revoked one carries none, so ending a connection always deletes them.
    check(
      "stripe_connections_credentials_check",
      sql`(${table.status} = 'revoked'
            and ${table.revocationReason} is not null
            and ${table.accessTokenCiphertext} is null
            and ${table.refreshTokenCiphertext} is null
            and ${table.apiKeyCiphertext} is null)
        or (${table.status} = 'active'
            and ${table.revocationReason} is null
            and ${table.method} = 'app'
            and ${table.accessTokenCiphertext} is not null
            and ${table.accessTokenExpiresAt} is not null
            and ${table.refreshTokenCiphertext} is not null
            and ${table.apiKeyCiphertext} is null)
        or (${table.status} = 'active'
            and ${table.revocationReason} is null
            and ${table.method} = 'restricted_key'
            and ${table.apiKeyCiphertext} is not null
            and ${table.accessTokenCiphertext} is null
            and ${table.refreshTokenCiphertext} is null)`,
    ),
  ],
);

export type StripeConnection = typeof stripeConnections.$inferSelect;
