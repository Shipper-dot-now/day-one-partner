import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type {
  MigrationPaymentData,
  MigrationSourceCustomerData,
} from "../migration-types.ts";
import { affiliates, programs } from "./affiliates.ts";
import { organization, user } from "./auth.ts";
import { referrals } from "./tracking.ts";

/** Source contacts survive import independently of financial attribution. */
export const importedCustomers = pgTable(
  "imported_customers",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    source: text({
      enum: ["tolt", "rewardful", "firstpromoter", "dub"],
    }).notNull(),
    sourceAccount: text().notNull(),
    externalId: text().notNull(),
    programId: uuid()
      .notNull()
      .references(() => programs.id, { onDelete: "restrict" }),
    livemode: boolean().notNull(),
    cutoverAt: timestamp({ withTimezone: true }).notNull(),
    profile: jsonb().$type<MigrationSourceCustomerData>().notNull(),
    fingerprint: text().notNull(),
    affiliateId: uuid().references(() => affiliates.id, {
      onDelete: "restrict",
    }),
    attributionIssue: text(),
    /**
     * The Stripe customers a billing tool (Chargebee, say) labelled with this
     * customer's source ID, found at the switch. Exactly one is a match.
     */
    billingReferenceMatches: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    stripeCustomerId: text(),
    stripeAccountId: text(),
    billingEvidence: text(),
    historyKnown: boolean().notNull().default(false),
    commissionedPayments: integer(),
    firstPaidAt: timestamp({ withTimezone: true }),
    historyEvidence: text(),
    termsConfirmed: boolean().notNull().default(false),
    /**
     * The source says they signed up but never paid: kept with their referrer,
     * but nothing to match in Stripe or review until they become a customer.
     */
    awaitingFirstPayment: boolean().notNull().default(false),
    /**
     * The source says they paid once but cancelled: kept with their referrer
     * and linked in Stripe if they're there, so the referrer earns if they
     * come back, but nothing to review while they don't pay.
     */
    noLongerPaying: boolean().notNull().default(false),
    referralId: uuid().references(() => referrals.id, { onDelete: "restrict" }),
    activationStatus: text({ enum: ["inactive", "queued", "active", "failed"] })
      .notNull()
      .default("inactive"),
    activationError: text(),
    catchupPhase: text({
      enum: [
        "invoices",
        "checkouts",
        "earn",
        "refunds",
        "disputes",
        "events",
        "complete",
      ],
    })
      .notNull()
      .default("invoices"),
    catchupCursor: text(),
    catchupStep: integer().notNull().default(0),
    catchupWatermark: timestamp({ withTimezone: true }),
    activatedByUserId: text().references(() => user.id, {
      onDelete: "restrict",
    }),
    reviewedByUserId: text().references(() => user.id, {
      onDelete: "restrict",
    }),
    revision: integer().notNull().default(0),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("imported_customers_source_key").on(
      table.workspaceId,
      table.source,
      table.sourceAccount,
      table.externalId,
    ),
    index("imported_customers_workspace_idx").on(table.workspaceId, table.id),
  ],
);
export type ImportedCustomer = typeof importedCustomers.$inferSelect;

export const customerMigrationPayments = pgTable(
  "customer_migration_payments",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    customerId: uuid()
      .notNull()
      .references(() => importedCustomers.id, { onDelete: "restrict" }),
    externalId: text().notNull(),
    paidAt: timestamp({ withTimezone: true }).notNull(),
    payment: jsonb().$type<MigrationPaymentData>().notNull(),
    processedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    uniqueIndex("customer_migration_payments_source_key").on(
      table.customerId,
      table.externalId,
    ),
  ],
);
