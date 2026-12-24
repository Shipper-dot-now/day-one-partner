import { sql } from "drizzle-orm";
import {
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
import { affiliates, programs, referralCodes } from "./affiliates.ts";
import { organization, user } from "./auth.ts";
import { providerEvents } from "./events.ts";
import { promotionCodeAssignments } from "./promotion-codes.ts";
import { SALE_PROVIDERS } from "./provider-connections.ts";

/**
 * A visit through an affiliate's link, recorded by the tracking script. Its
 * id is what the visitor's browser remembers and hands to Stripe, so a sale
 * can be traced to the exact click. IPs are stored only as a keyed hash:
 * enough to spot repeats and self-referrals, not to identify anyone.
 */
export const clicks = pgTable(
  "clicks",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    programId: uuid()
      .notNull()
      .references(() => programs.id, { onDelete: "cascade" }),
    affiliateId: uuid()
      .notNull()
      .references(() => affiliates.id, { onDelete: "cascade" }),
    referralCodeId: uuid()
      .notNull()
      .references(() => referralCodes.id, { onDelete: "cascade" }),
    /** Original offline visit. Only shortens eligibility, never proves when a click was recorded. */
    visitedAt: timestamp({ withTimezone: true }),
    landingUrl: text(),
    referrer: text(),
    ipHash: text(),
    userAgent: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("clicks_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
    ),
    index("clicks_affiliate_ip_created_idx").on(
      table.affiliateId,
      table.ipHash,
      table.createdAt,
    ),
  ],
);

/** Postgres ignores nulls in least, so older and online clicks use createdAt. */
export const clickWindowStart =
  sql`least(${clicks.createdAt}, ${clicks.visitedAt})`.mapWith(
    clicks.createdAt,
  );

/**
 * A visitor who signed up on the company's site after clicking an
 * affiliate's link, as the tracking script reported it. Only a hash of the
 * email is kept (signupEmailHash), so a payment under that email from any
 * device or browser can still be traced to the click. One sign-up per
 * click, and the first one for an address wins.
 */
export const signups = pgTable(
  "signups",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    clickId: uuid()
      .notNull()
      .references(() => clicks.id, { onDelete: "cascade" }),
    emailHash: text().notNull(),
    /** The keyed hash of the IP it was reported from, like the click's. */
    ipHash: text(),
    /**
     * Reported from another connection than the click (or one we couldn't
     * tell), and taken only because the page was on the company's website:
     * a sale it credits is held for review.
     */
    otherConnection: boolean().notNull().default(false),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("signups_workspace_email_key").on(
      table.workspaceId,
      table.emailHash,
    ),
    uniqueIndex("signups_click_key").on(table.clickId),
    // Counting an affiliate's sign-ups of the last day (the daily cap).
    index("signups_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
    ),
  ],
);

/**
 * Who referred a paying customer: the link between a Stripe customer (or,
 * for a guest checkout, a single payment), or a Paddle or Polar customer,
 * and the affiliate credited for it. Written once, at the first conversion, and never changed, so later
 * clicks can't steal a customer and commissions stay with one affiliate.
 */
export const referrals = pgTable(
  "referrals",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    programId: uuid()
      .notNull()
      .references(() => programs.id, { onDelete: "cascade" }),
    affiliateId: uuid()
      .notNull()
      .references(() => affiliates.id, { onDelete: "cascade" }),
    /** Null when the sale came through a bare code, not a recorded click. */
    clickId: uuid().references(() => clicks.id, { onDelete: "set null" }),
    livemode: boolean().notNull(),
    /** Where the customer pays; Stripe's ids or the other's customer id. */
    provider: text({ enum: SALE_PROVIDERS }).notNull().default("stripe"),
    stripeCustomerId: text(),
    stripePaymentIntentId: text(),
    /** The Paddle (ctm_…) or Polar customer, for those providers. */
    providerCustomerId: text(),
    source: text({
      enum: [
        "checkout",
        "customer_metadata",
        "subscription_metadata",
        "import",
        "promotion_code",
        "signup",
        // Credited by hand in the dashboard (creditedByUserId).
        "manual",
      ],
    }).notNull(),
    /** Who credited the customer by hand, for a manual referral. */
    creditedByUserId: text().references(() => user.id, {
      onDelete: "set null",
    }),
    promotionCodeAssignmentId: uuid().references(
      () => promotionCodeAssignments.id,
    ),
    /** The Stripe event that created the referral, for auditing. */
    providerEventId: uuid().references(() => providerEvents.id, {
      onDelete: "set null",
    }),
    /**
     * When the customer was referred: the click's time for a link, else
     * when Stripe recorded the event that credited them. Payments made
     * before it don't earn (see earnCommission). Null on referrals made
     * before this was recorded, and on imported ones (see importedCutoverAt).
     */
    referredAt: timestamp({ withTimezone: true }),
    importedCutoverAt: timestamp({ withTimezone: true }),
    importedFirstPaidAt: timestamp({ withTimezone: true }),
    importedActivationReady: boolean().notNull().default(true),
    importedHistoryKnown: boolean().notNull().default(true),
    importedCommissioned: integer().notNull().default(0),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("referrals_customer_key")
      .on(table.workspaceId, table.livemode, table.stripeCustomerId)
      .where(sql`${table.stripeCustomerId} is not null`),
    uniqueIndex("referrals_payment_intent_key")
      .on(table.workspaceId, table.livemode, table.stripePaymentIntentId)
      .where(sql`${table.stripePaymentIntentId} is not null`),
    uniqueIndex("referrals_provider_customer_key")
      .on(
        table.workspaceId,
        table.livemode,
        table.provider,
        table.providerCustomerId,
      )
      .where(sql`${table.providerCustomerId} is not null`),
    index("referrals_affiliate_idx").on(table.affiliateId),
    index("referrals_provider_event_idx")
      .on(table.providerEventId)
      .where(sql`${table.providerEventId} is not null`),
    // A Stripe referral names a Stripe customer or payment; any other
    // names that provider's customer, and never a Stripe id.
    check(
      "referrals_subject_check",
      sql`(${table.provider} = 'stripe'
            and ${table.providerCustomerId} is null
            and (${table.stripeCustomerId} is not null or ${table.stripePaymentIntentId} is not null))
        or (${table.provider} <> 'stripe'
            and ${table.providerCustomerId} is not null
            and ${table.stripeCustomerId} is null
            and ${table.stripePaymentIntentId} is null)`,
    ),
  ],
);

/**
 * A site the tracking script has loaded on, so "Check my setup" can tell a
 * company whether the script is really on the website its links point to.
 * One row per host, refreshed at most every few minutes.
 */
export const scriptSightings = pgTable(
  "script_sightings",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    host: text().notNull(),
    firstSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("script_sightings_workspace_host_key").on(
      table.workspaceId,
      table.host,
    ),
  ],
);

export type Click = typeof clicks.$inferSelect;
export type Referral = typeof referrals.$inferSelect;
