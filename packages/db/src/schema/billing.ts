import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";

/**
 * A workspace as our own customer: its customer and subscription in our
 * Stripe account. Subscription fields mirror Stripe, updated from its
 * events.
 */
export const workspaceBilling = pgTable(
  "workspace_billing",
  {
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    livemode: boolean().notNull(),
    stripeCustomerId: text().notNull(),
    stripeSubscriptionId: text(),
    /** The price the subscription is on, from its latest event. */
    stripePriceId: text(),
    /** Stripe's subscription status: active, past_due, canceled… */
    subscriptionStatus: text(),
    currentPeriodEnd: timestamp({ withTimezone: true }),
    /**
     * When the newest subscription event applied was created. Stripe can
     * deliver events out of order; an older one never overwrites a newer.
     */
    subscriptionEventAt: timestamp({ withTimezone: true }),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("workspace_billing_key").on(table.workspaceId, table.livemode),
    uniqueIndex("workspace_billing_customer_key").on(table.stripeCustomerId),
  ],
);

/**
 * A workspace's measured usage for one calendar month (UTC), refreshed by
 * the worker. Only USD counts towards the limit; other currencies are kept
 * alongside so the dashboard can show them.
 */
export const billingUsage = pgTable(
  "billing_usage",
  {
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    livemode: boolean().notNull(),
    /** "2026-10". */
    month: text().notNull(),
    basis: text({ enum: ["affiliate_revenue", "total_revenue"] }).notNull(),
    /** USD, in cents. */
    amount: bigint({ mode: "bigint" }).notNull(),
    /** Not counted: { EUR: "12000" } in minor units. */
    otherCurrencies: jsonb().notNull().default({}),
    computedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex("billing_usage_key").on(
      table.workspaceId,
      table.livemode,
      table.month,
    ),
    check("billing_usage_month_check", sql`${table.month} ~ '^\\d{4}-\\d{2}$'`),
  ],
);

/**
 * A usage fee we added to a workspace's Stripe invoice, one per month. The
 * row is written before Stripe is asked, so a crash can't charge twice:
 * a pending row is finished, never repeated.
 */
export const billingCharges = pgTable(
  "billing_charges",
  {
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    livemode: boolean().notNull(),
    month: text().notNull(),
    /** The usage the fee was worked out from, and the fee, in USD cents. */
    usage: bigint({ mode: "bigint" }).notNull(),
    amount: bigint({ mode: "bigint" }).notNull(),
    stripeInvoiceItemId: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("billing_charges_key").on(
      table.workspaceId,
      table.livemode,
      table.month,
    ),
    check("billing_charges_amount_check", sql`${table.amount} > 0`),
  ],
);

/**
 * What we charge workspaces from a month on, as our staff set it. Rows are
 * only ever added: a month is billed on the latest terms started by then
 * (see termsForMonth), and with none, on the install's env settings.
 */
export const billingTerms = pgTable(
  "billing_terms",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    /** Our Stripe account's mode: test and live prices are separate. */
    livemode: boolean().notNull(),
    /** "2026-11": in force from the start of this month (UTC). */
    startsMonth: text().notNull(),
    model: text({ enum: ["flat", "percentage"] }).notNull(),
    /** Monthly usage that stays free, in USD cents. */
    freeUpTo: bigint({ mode: "bigint" }).notNull(),
    /** Percentage plans: the fee on usage above the limit; 150 is 1.5%. */
    rateBasisPoints: integer(),
    basis: text({ enum: ["affiliate_revenue", "total_revenue"] }).notNull(),
    /** The Stripe price in our account that subscribers are moved to. */
    priceId: text().notNull(),
    createdBy: text()
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("billing_terms_mode_idx").on(table.livemode, table.startsMonth),
    check(
      "billing_terms_month_check",
      sql`${table.startsMonth} ~ '^\\d{4}-\\d{2}$'`,
    ),
    check("billing_terms_free_check", sql`${table.freeUpTo} >= 0`),
    check(
      "billing_terms_rate_check",
      sql`(${table.model} = 'flat' and ${table.rateBasisPoints} is null) or (${table.model} = 'percentage' and ${table.rateBasisPoints} between 1 and 10000)`,
    ),
  ],
);

export type BillingTermsRow = typeof billingTerms.$inferSelect;
export type WorkspaceBilling = typeof workspaceBilling.$inferSelect;
export type BillingUsage = typeof billingUsage.$inferSelect;
export type BillingCharge = typeof billingCharges.$inferSelect;
