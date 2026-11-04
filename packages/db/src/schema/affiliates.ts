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
import { organization, user } from "./auth.ts";

/**
 * A company's affiliate program: who may join, how sales are attributed and
 * what affiliates earn. A workspace can run several (say, one per product);
 * each has its own public sign-up page at /join/{slug}.
 */
export const programs = pgTable(
  "programs",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    name: text().notNull(),
    /** The public sign-up page's address; unique across the platform. */
    slug: text().notNull(),
    /** Affiliate links point here, with ?via=<code> added. */
    websiteUrl: text().notNull(),
    approval: text({ enum: ["auto", "manual"] })
      .notNull()
      .default("manual"),
    attribution: text({ enum: ["last_click", "first_click"] })
      .notNull()
      .default("last_click"),
    /** How long a click is remembered in the visitor's browser. */
    cookieDays: integer().notNull().default(60),
    /** How long a commission stays pending (refundable) before it's due. */
    holdDays: integer().notNull().default(30),
    /**
     * A Stripe coupon a referred customer gets, applied by the company's
     * checkout when there's a referral (the Tracking page shows how).
     */
    customerCouponId: text(),
    commissionType: text({ enum: ["percentage", "flat"] }).notNull(),
    /** Percentage commissions, in basis points (2_000 = 20%). */
    commissionBasisPoints: integer(),
    /** Flat commissions, in the currency's minor unit. */
    commissionAmount: bigint({ mode: "bigint" }),
    commissionCurrency: text(),
    commissionDuration: text({ enum: ["once", "months", "lifetime"] })
      .notNull()
      .default("once"),
    commissionMonths: integer(),
    /** Optional initial percentage, selected by successful payment ordinal. */
    commissionInitialBasisPoints: integer(),
    commissionInitialPayments: integer(),
    /**
     * Whether affiliates are emailed when they earn. Off while a company
     * tries an import out; commissions earned meanwhile are never announced.
     */
    commissionEmails: boolean().notNull().default(true),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("programs_slug_key").on(table.slug),
    index("programs_workspace_idx").on(table.workspaceId),
    // The database refuses a rule the commission engine couldn't apply.
    check(
      "programs_commission_reward_check",
      sql`(${table.commissionType} = 'percentage'
            and ${table.commissionBasisPoints} between 1 and 10000
            and ${table.commissionAmount} is null
            and ${table.commissionCurrency} is null)
        or (${table.commissionType} = 'flat'
            and ${table.commissionAmount} > 0
            and ${table.commissionCurrency} ~ '^[A-Z]{3}$'
            and ${table.commissionBasisPoints} is null)`,
    ),
    check(
      "programs_commission_duration_check",
      sql`(${table.commissionDuration} = 'months') = (${table.commissionMonths} is not null)
        and coalesce(${table.commissionMonths} between 1 and 120, true)`,
    ),
    check(
      "programs_commission_initial_check",
      sql`(${table.commissionInitialBasisPoints} is null and ${table.commissionInitialPayments} is null)
        or (${table.commissionType} = 'percentage'
          and ${table.commissionDuration} <> 'once'
          and ${table.commissionInitialBasisPoints} is not null
          and ${table.commissionInitialPayments} is not null
          and ${table.commissionInitialBasisPoints} between 1 and 10000
          and ${table.commissionInitialPayments} between 1 and 10000)`,
    ),
    check(
      "programs_days_check",
      sql`${table.cookieDays} between 1 and 365 and ${table.holdDays} between 0 and 365`,
    ),
  ],
);

/**
 * A person's membership of one program. Affiliates are ordinary users, so
 * one login can join many companies' programs; each membership has its own
 * status and referral codes.
 */
export const affiliates = pgTable(
  "affiliates",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    programId: uuid()
      .notNull()
      .references(() => programs.id, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    status: text({ enum: ["pending", "approved", "rejected", "suspended"] })
      .notNull()
      .default("pending"),
    /** What the applicant told the company about how they'll promote it. */
    applicationNote: text(),
    appliedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp({ withTimezone: true }),
    decidedByUserId: text().references(() => user.id, {
      onDelete: "set null",
    }),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("affiliates_program_user_key").on(
      table.programId,
      table.userId,
    ),
    index("affiliates_workspace_idx").on(table.workspaceId),
    index("affiliates_user_idx").on(table.userId),
  ],
);

/**
 * The codes in an affiliate's links (?via=code). Codes are unique within a
 * workspace, since the tracking script knows the workspace but not the
 * program, and are never reused: links already shared keep pointing at the
 * same affiliate.
 */
export const referralCodes = pgTable(
  "referral_codes",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    affiliateId: uuid()
      .notNull()
      .references(() => affiliates.id, { onDelete: "cascade" }),
    /** Lowercase; see normalizeReferralCode in @dop/core. */
    code: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("referral_codes_workspace_code_key").on(
      table.workspaceId,
      table.code,
    ),
    index("referral_codes_affiliate_idx").on(table.affiliateId),
  ],
);

export type Program = typeof programs.$inferSelect;
export type Affiliate = typeof affiliates.$inferSelect;
export type ReferralCode = typeof referralCodes.$inferSelect;
