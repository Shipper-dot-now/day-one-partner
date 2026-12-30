import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { affiliates } from "./affiliates.ts";
import { organization, user } from "./auth.ts";

/** Where a promoter can ask to be paid: their own PayPal or Wise account. */
export const PROFILE_METHODS = ["paypal", "wise"] as const;

/**
 * How a payout is paid: to the promoter's PayPal or Wise account, or by
 * managed payouts (the hosted service pays them; see managed-payouts.ts).
 */
export const PAYOUT_METHODS = [...PROFILE_METHODS, "managed"] as const;

/**
 * Where a promoter wants to be paid, as they entered it. One per person; a
 * company sees it only once they've joined or accepted that company (see
 * companyPayoutDetails).
 */
export const payoutProfiles = pgTable(
  "payout_profiles",
  {
    userId: text()
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    method: text({ enum: PROFILE_METHODS }).notNull(),
    /** The PayPal or Wise account's email address. */
    email: text().notNull(),
    /** The name on that account, for the company's records and Wise. */
    accountName: text().notNull(),
    /**
     * When the person themselves saved these, signed in. Null for details an
     * import put here before each company kept its own: never used or shown.
     */
    confirmedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    check(
      "payout_profiles_length_check",
      sql`char_length(${table.email}) between 3 and 254 and char_length(${table.accountName}) between 1 and 100`,
    ),
  ],
);

/** One run of paying promoters: what was exported together. */
export const payoutBatches = pgTable(
  "payout_batches",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    livemode: boolean().notNull(),
    createdByUserId: text().references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("payout_batches_workspace_idx").on(
      table.workspaceId,
      table.livemode,
      table.createdAt,
    ),
  ],
);

/**
 * What one promoter is being paid in one currency. While pending it only
 * reserves the money; marking it paid adds the ledger entry that takes it
 * off their balance. The recipient is copied from their payout profile, so
 * a later change of details doesn't rewrite where a payment went.
 */
export const payouts = pgTable(
  "payouts",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    batchId: uuid()
      .notNull()
      .references(() => payoutBatches.id, { onDelete: "restrict" }),
    affiliateId: uuid()
      .notNull()
      .references(() => affiliates.id, { onDelete: "restrict" }),
    livemode: boolean().notNull(),
    amount: bigint({ mode: "bigint" }).notNull(),
    currency: text().notNull(),
    method: text({ enum: PAYOUT_METHODS }).notNull(),
    recipientEmail: text().notNull(),
    recipientName: text().notNull(),
    /** Returned: paid, then sent back (an unclaimed PayPal payment, say). */
    status: text({ enum: ["pending", "paid", "cancelled", "returned"] })
      .notNull()
      .default("pending"),
    paidAt: timestamp({ withTimezone: true }),
    /** Null when the payout provider confirmed it, or the company didn't say. */
    paidByUserId: text().references(() => user.id, { onDelete: "set null" }),
    /**
     * Sent through the company's connected PayPal or Wise account, rather
     * than by hand: set when sending is asked for, after which only the
     * provider's answer settles it (no file includes it, and it can't be
     * marked paid or cancelled by hand).
     */
    sentVia: text({ enum: PAYOUT_METHODS }),
    sendRequestedAt: timestamp({ withTimezone: true }),
    /**
     * Last put in a PayPal or Wise file, which the company may have paid
     * from: such a payout is never sent through a connected account too.
     */
    exportedAt: timestamp({ withTimezone: true }),
    /**
     * The key it goes to the provider under, fixed when sending is asked
     * for, so every retry uses the same one and the provider pays it once.
     */
    sendKey: text(),
    /** When the provider accepted it, with its ids for it. */
    sentAt: timestamp({ withTimezone: true }),
    providerBatchId: text(),
    providerItemId: text(),
    /** The provider's latest status for it, as the provider says it. */
    providerStatus: text(),
    /** Why the provider refused or failed it, in words for the company. */
    providerError: text(),
    cancelledAt: timestamp({ withTimezone: true }),
    returnedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("payouts_batch_affiliate_key").on(
      table.batchId,
      table.affiliateId,
      table.currency,
    ),
    // One open payout per promoter and currency, so money is never
    // reserved twice.
    uniqueIndex("payouts_open_key")
      .on(table.affiliateId, table.currency)
      .where(sql`${table.status} = 'pending'`),
    index("payouts_workspace_idx").on(table.workspaceId, table.status),
    // Payouts whose provider hasn't settled them yet, for the status check.
    index("payouts_sending_idx")
      .on(table.sentAt)
      .where(sql`${table.sentVia} is not null`),
    check("payouts_amount_check", sql`${table.amount} > 0`),
    check(
      "payouts_sending_check",
      sql`(${table.sentVia} is null) = (${table.sendRequestedAt} is null) and (${table.sentAt} is null or ${table.sentVia} is not null)`,
    ),
    check(
      "payouts_status_check",
      sql`(${table.status} in ('paid', 'returned')) = (${table.paidAt} is not null) and (${table.status} = 'cancelled') = (${table.cancelledAt} is not null) and (${table.status} = 'returned') = (${table.returnedAt} is not null)`,
    ),
  ],
);

/**
 * When a workspace was last reminded that promoters are waiting to be paid,
 * so the reminder goes out at most once a week.
 */
export const payoutReminders = pgTable(
  "payout_reminders",
  {
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    livemode: boolean().notNull(),
    sentAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex("payout_reminders_key").on(table.workspaceId, table.livemode),
  ],
);

export type PayoutProfile = typeof payoutProfiles.$inferSelect;
export type PayoutBatch = typeof payoutBatches.$inferSelect;
export type Payout = typeof payouts.$inferSelect;

/**
 * A workspace's own PayPal or Wise account, connected to send payouts
 * from. The money moves from the company's account straight to promoters;
 * Day One Partner never holds it. Credentials are encrypted by the
 * application before they reach this table.
 */
export const payoutAccounts = pgTable(
  "payout_accounts",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    provider: text({ enum: PAYOUT_METHODS }).notNull(),
    livemode: boolean().notNull(),
    /** PayPal's merchant id, or the Wise business profile's id. */
    accountId: text().notNull(),
    accountName: text(),
    status: text({ enum: ["active", "revoked"] })
      .notNull()
      .default("active"),
    revocationReason: text({ enum: ["disconnected", "credentials_rejected"] }),
    /** JSON of the provider's credentials, encrypted. */
    credentialsCiphertext: text(),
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
    uniqueIndex("payout_accounts_workspace_key").on(
      table.workspaceId,
      table.provider,
      table.livemode,
    ),
    check(
      "payout_accounts_credentials_check",
      sql`(${table.status} = 'active') = (${table.credentialsCiphertext} is not null and ${table.revocationReason} is null)`,
    ),
  ],
);

/**
 * Paying promoters automatically: on this day each month, everyone ready
 * is put in a batch and sent through the connected account for their
 * payout method. No row means it's off.
 */
export const payoutSchedules = pgTable(
  "payout_schedules",
  {
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    livemode: boolean().notNull(),
    /** 1 to 28, so every month has it. */
    dayOfMonth: integer().notNull(),
    /** The month (YYYY-MM) of the last run, so a month runs once. */
    lastRunMonth: text(),
    updatedByUserId: text().references(() => user.id, {
      onDelete: "set null",
    }),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("payout_schedules_key").on(table.workspaceId, table.livemode),
    check(
      "payout_schedules_day_check",
      sql`${table.dayOfMonth} between 1 and 28`,
    ),
  ],
);

export type PayoutAccount = typeof payoutAccounts.$inferSelect;
export type PayoutSchedule = typeof payoutSchedules.$inferSelect;
