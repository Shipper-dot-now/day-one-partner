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
     * When the subscription stopped paying (its payment failed, or it
     * ended), for the grace before the workspace locks; null while paying.
     */
    problemSince: timestamp({ withTimezone: true }),
    /**
     * When the newest subscription event applied was created. Stripe can
     * deliver events out of order; an older one never overwrites a newer.
     */
    subscriptionEventAt: timestamp({ withTimezone: true }),
    /**
     * The billing country the owner gave at checkout. Null for a card from
     * before we asked; those are never checked against Stripe's.
     */
    billingCountry: text(),
    /**
     * When its card was turned away because the billing country was changed
     * on Stripe's page to one we can't bill; null once another is accepted.
     */
    countryRefusedAt: timestamp({ withTimezone: true }),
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
    /**
     * "mrr" rows hold the company's MRR at `computedAt`: once that's past
     * the month's end, it's how the month closed.
     */
    basis: text({
      enum: ["affiliate_revenue", "total_revenue", "mrr"],
    }).notNull(),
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
 * A usage fee we charged a workspace in Stripe, one per month. The row is
 * written before Stripe is asked, so a crash can't charge twice: a pending
 * row is finished, never repeated. A percentage fee is an item on the next
 * subscription invoice; a monthly fee is its own invoice, charged as soon
 * as the month goes over. If the card fails, it locks the workspace until
 * it's paid.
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
    /** Charged on its own invoice, not added to the next one. */
    standalone: boolean().notNull().default(false),
    /** The standalone invoice, and Stripe's page where it can be paid. */
    stripeInvoiceId: text(),
    payUrl: text(),
    /** When the card first declined it, for the grace before locking. */
    declinedAt: timestamp({ withTimezone: true }),
    /**
     * When the email about this fee was delivered to an owner. A fee
     * without it is never charged. A month that follows a charged one
     * keeps that one's: only the first charge is announced.
     */
    noticedAt: timestamp({ withTimezone: true }),
    /** The day that email gives for the charge; never charged before it. */
    chargeFrom: timestamp({ withTimezone: true }),
    /** When a standalone invoice was paid, or voided by our staff. */
    settledAt: timestamp({ withTimezone: true }),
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
    model: text({ enum: ["flat", "percentage", "monthly_fee"] }).notNull(),
    /** Monthly usage that stays free, in USD cents. */
    freeUpTo: bigint({ mode: "bigint" }).notNull(),
    /** Percentage plans: the fee on usage above the limit; 150 is 1.5%. */
    rateBasisPoints: integer(),
    /** Monthly-fee plans: the fee for each month over the limit, USD cents. */
    monthlyFee: bigint({ mode: "bigint" }),
    basis: text({
      enum: ["affiliate_revenue", "total_revenue", "mrr"],
    }).notNull(),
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
    // Each plan carries exactly what it charges by.
    check(
      "billing_terms_plan_check",
      sql`(${table.model} = 'flat' and ${table.rateBasisPoints} is null and ${table.monthlyFee} is null) or (${table.model} = 'percentage' and ${table.rateBasisPoints} between 1 and 10000 and ${table.monthlyFee} is null) or (${table.model} = 'monthly_fee' and ${table.monthlyFee} > 0 and ${table.rateBasisPoints} is null)`,
    ),
  ],
);

/**
 * The billing emails a workspace was sent about one problem (keyed by when
 * it started), so each goes out once: a row is written in the same
 * transaction that queues the emails.
 */
export const billingNotices = pgTable(
  "billing_notices",
  {
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    livemode: boolean().notNull(),
    /** When the problem started; "resolved" closes it. */
    problemSince: timestamp({ withTimezone: true }).notNull(),
    notice: text({
      enum: [
        "failed",
        "locks_soon",
        "locked",
        "pauses_soon",
        "paused",
        "resolved",
      ],
    }).notNull(),
    sentAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex("billing_notices_key").on(
      table.workspaceId,
      table.livemode,
      table.problemSince,
      table.notice,
    ),
  ],
);

/**
 * Workspaces exempt from billing, in both modes: never charged a fee,
 * never warned, locked or paused. Rows are written directly in the
 * database; there's no route for them. Deleting the row ends it.
 */
export const freeWorkspaces = pgTable("free_workspaces", {
  workspaceId: text()
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  /** Optional: the user who asked for it, for the record. */
  createdBy: text().references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

/**
 * When we first read a workspace's MRR: its free start (30 days, or its
 * first $10k of affiliate revenue) counts from here.
 */
export const billingStarts = pgTable(
  "billing_starts",
  {
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    livemode: boolean().notNull(),
    startedAt: timestamp({ withTimezone: true }).notNull(),
    /** MRR then, USD cents. */
    mrr: bigint({ mode: "bigint" }).notNull(),
  },
  (table) => [
    uniqueIndex("billing_starts_key").on(table.workspaceId, table.livemode),
  ],
);

/**
 * Workspaces from before we billed on MRR and asked for a card at the
 * start. They were told they pay only for months their affiliates bring in
 * over the limit, with no card needed, so they keep both: a month costs
 * them nothing unless that's true as well. Deleting a row ends it.
 */
export const earlierWorkspaces = pgTable("earlier_workspaces", {
  workspaceId: text()
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

export type BillingTermsRow = typeof billingTerms.$inferSelect;
export type WorkspaceBilling = typeof workspaceBilling.$inferSelect;
export type BillingUsage = typeof billingUsage.$inferSelect;
export type BillingCharge = typeof billingCharges.$inferSelect;
