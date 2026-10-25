import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { affiliates } from "./affiliates.ts";
import { organization, user } from "./auth.ts";

export const PAYOUT_METHODS = ["paypal", "wise"] as const;

/**
 * Where a promoter wants to be paid. One per person, shared by every
 * program they promote: each company pays them the same way.
 */
export const payoutProfiles = pgTable(
  "payout_profiles",
  {
    userId: text()
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    method: text({ enum: PAYOUT_METHODS }).notNull(),
    /** The PayPal or Wise account's email address. */
    email: text().notNull(),
    /** The name on that account, for the company's records and Wise. */
    accountName: text().notNull(),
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
    paidByUserId: text().references(() => user.id, { onDelete: "set null" }),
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
    check("payouts_amount_check", sql`${table.amount} > 0`),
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
