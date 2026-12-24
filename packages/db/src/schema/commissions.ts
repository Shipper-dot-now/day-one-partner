import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { affiliates, programs } from "./affiliates.ts";
import { organization, user } from "./auth.ts";
import { providerEvents } from "./events.ts";
import { payouts } from "./payouts.ts";
import { SALE_PROVIDERS } from "./provider-connections.ts";
import { referrals } from "./tracking.ts";

/**
 * What one referred payment earned: a paid Stripe invoice, a one-off
 * Checkout payment with no invoice, or a Paddle transaction or Polar order. The amounts here describe the sale and the
 * commission as first earned; everything that changes the affiliate's money
 * afterwards (refunds, disputes, rejections, an earlier payment arriving
 * late) is a ledger entry. Review, notification and reassignment fields
 * record what happened to that original award.
 */
export const commissions = pgTable(
  "commissions",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    programId: uuid()
      .notNull()
      .references(() => programs.id, { onDelete: "restrict" }),
    affiliateId: uuid()
      .notNull()
      .references(() => affiliates.id, { onDelete: "restrict" }),
    referralId: uuid()
      .notNull()
      .references(() => referrals.id, { onDelete: "restrict" }),
    livemode: boolean().notNull(),
    /** Where the payment was made; the ids below are that provider's. */
    provider: text({ enum: SALE_PROVIDERS }).notNull().default("stripe"),
    stripeInvoiceId: text(),
    /** Set for one-off payments, which have no invoice. */
    stripePaymentIntentId: text(),
    stripeCustomerId: text(),
    /** The Paddle transaction (txn_…) or Polar order, for those providers. */
    providerPaymentId: text(),
    providerCustomerId: text(),
    /** What the customer paid, tax included, in the sale's currency. */
    paidAmount: bigint({ mode: "bigint" }).notNull(),
    /** The part of it that earns commission: paid minus tax. */
    baseAmount: bigint({ mode: "bigint" }).notNull(),
    saleCurrency: text().notNull(),
    /** The commission as earned, in the reward's currency. */
    amount: bigint({ mode: "bigint" }).notNull(),
    currency: text().notNull(),
    /** The program's rule when this was earned; later rule changes don't apply. */
    rule: jsonb().notNull(),
    paidAt: timestamp({ withTimezone: true }).notNull(),
    /** When the hold period ends and the commission becomes due. */
    dueAt: timestamp({ withTimezone: true }).notNull(),
    review: text({ enum: ["clear", "held", "rejected"] })
      .notNull()
      .default("clear"),
    /** Why it was held for review, in words the company sees. */
    reviewReason: text(),
    reviewedAt: timestamp({ withTimezone: true }),
    reviewedByUserId: text().references(() => user.id, {
      onDelete: "set null",
    }),
    providerEventId: uuid().references(() => providerEvents.id, {
      onDelete: "set null",
    }),
    /** An earlier referral displaced this award. Its history stays intact,
     * but the payment can earn again for the correct affiliate. */
    reassignedAt: timestamp({ withTimezone: true }),
    /** When the "you earned" email was queued, so it goes out once. */
    earnedNotifiedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Pruning old provider events looks for the ones still pointed at.
    index("commissions_provider_event_idx")
      .on(table.providerEventId)
      .where(sql`${table.providerEventId} is not null`),
    uniqueIndex("commissions_invoice_key")
      .on(table.workspaceId, table.livemode, table.stripeInvoiceId)
      .where(
        sql`${table.stripeInvoiceId} is not null and ${table.reassignedAt} is null`,
      ),
    uniqueIndex("commissions_payment_intent_key")
      .on(table.workspaceId, table.livemode, table.stripePaymentIntentId)
      .where(
        sql`${table.stripeInvoiceId} is null and ${table.reassignedAt} is null`,
      ),
    uniqueIndex("commissions_provider_payment_key")
      .on(
        table.workspaceId,
        table.livemode,
        table.provider,
        table.providerPaymentId,
      )
      .where(
        sql`${table.providerPaymentId} is not null and ${table.reassignedAt} is null`,
      ),
    index("commissions_workspace_paid_idx").on(table.workspaceId, table.paidAt),
    index("commissions_affiliate_idx").on(table.affiliateId),
    index("commissions_referral_idx").on(table.referralId),
    index("commissions_unnotified_idx")
      .on(table.createdAt)
      .where(sql`${table.earnedNotifiedAt} is null`),
    // A Stripe commission names its invoice or payment; any other names
    // that provider's payment, and never a Stripe id.
    check(
      "commissions_payment_check",
      sql`(${table.provider} = 'stripe'
            and ${table.providerPaymentId} is null
            and (${table.stripeInvoiceId} is not null or ${table.stripePaymentIntentId} is not null))
        or (${table.provider} <> 'stripe'
            and ${table.providerPaymentId} is not null
            and ${table.stripeInvoiceId} is null
            and ${table.stripePaymentIntentId} is null
            and ${table.stripeCustomerId} is null)`,
    ),
    check(
      "commissions_amounts_check",
      sql`${table.amount} > 0 and ${table.baseAmount} >= 0 and ${table.paidAmount} >= 0`,
    ),
  ],
);

/**
 * Every change to what an affiliate is owed, as a signed amount. Entries are
 * never updated or deleted (a database trigger refuses it): a correction is
 * a new entry. Each has a key that makes it happen once, so a repeated Stripe
 * event or job can't count twice. An affiliate's balance is the sum.
 */
export const ledgerEntries = pgTable(
  "ledger_entries",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    affiliateId: uuid()
      .notNull()
      .references(() => affiliates.id, { onDelete: "restrict" }),
    /** Test-mode money and live money are separate balances. */
    livemode: boolean().notNull(),
    /** Null only for entries that aren't about one commission. */
    commissionId: uuid().references(() => commissions.id, {
      onDelete: "restrict",
    }),
    /** For payout entries: the payment that took the money off the balance. */
    payoutId: uuid().references(() => payouts.id, { onDelete: "restrict" }),
    kind: text({
      enum: [
        "earned",
        "refund",
        "refund_reversed",
        "dispute",
        "dispute_reinstated",
        "rejected",
        // An earlier payment by the customer arrived late, and this one is
        // past the time their affiliate earns for.
        "superseded",
        "opening_balance",
        "payout",
        // A paid payout that came back: its amount is owed again.
        "payout_returned",
        // A company's correction to one commission, up or down, with its
        // reason in commission_adjustments.
        "adjustment",
      ],
    }).notNull(),
    amount: bigint({ mode: "bigint" }).notNull(),
    currency: text().notNull(),
    /** Imported liabilities awaiting approval stay outside payable funds. */
    openingBalanceHeld: boolean().notNull().default(false),
    /**
     * An imported balance the old platform hadn't made due yet (a commission
     * still in its hold period there): pending until then, like one here.
     */
    openingBalanceDueAt: timestamp({ withTimezone: true }),
    /**
     * For refunds and disputes: the amount the payment provider gave back
     * (Stripe's, Paddle's or Polar's, despite the name), signed like the
     * entry's effect on the refunded total. Keeps partial refunds exact.
     */
    stripeAmount: bigint({ mode: "bigint" }),
    /** The provider's refund, dispute or adjustment behind the entry. */
    stripeObjectId: text(),
    idempotencyKey: text().notNull(),
    providerEventId: uuid().references(() => providerEvents.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("ledger_entries_key").on(
      table.workspaceId,
      table.idempotencyKey,
    ),
    index("ledger_entries_affiliate_idx").on(table.affiliateId, table.currency),
    index("ledger_entries_commission_idx").on(table.commissionId),
    index("ledger_entries_provider_event_idx")
      .on(table.providerEventId)
      .where(sql`${table.providerEventId} is not null`),
    check(
      "ledger_entries_opening_hold_check",
      sql`not ${table.openingBalanceHeld} or (${table.kind} = 'opening_balance' and ${table.commissionId} is null)`,
    ),
    check(
      "ledger_entries_opening_due_check",
      sql`${table.openingBalanceDueAt} is null or (${table.kind} = 'opening_balance' and ${table.commissionId} is null)`,
    ),
    check(
      "ledger_entries_payout_check",
      sql`(${table.kind} in ('payout', 'payout_returned')) = (${table.payoutId} is not null)`,
    ),
    check(
      "ledger_entries_adjustment_check",
      sql`${table.kind} <> 'adjustment' or (${table.commissionId} is not null and ${table.amount} <> 0)`,
    ),
  ],
);

/**
 * Which Stripe payment paid which invoice, so a refund or dispute (which
 * names the payment) finds the invoice's commission. Learned from Stripe's
 * invoice payment events and from older invoice payloads.
 */
export const invoicePayments = pgTable(
  "invoice_payments",
  {
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    livemode: boolean().notNull(),
    stripePaymentIntentId: text().notNull(),
    stripeInvoiceId: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("invoice_payments_key").on(
      table.workspaceId,
      table.livemode,
      table.stripePaymentIntentId,
      table.stripeInvoiceId,
    ),
  ],
);

/** One daily comparison of our records with Stripe, for one connection. */
export const reconciliationRuns = pgTable(
  "reconciliation_runs",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    livemode: boolean().notNull(),
    /** matched: nothing to do; fixed: we filled gaps; failed: couldn't check. */
    status: text({ enum: ["matched", "fixed", "failed"] }).notNull(),
    /** What was compared, e.g. { invoices: 120, refunds: 3 }. */
    checked: jsonb().notNull().default({}),
    /** What was missing and has been filled, by kind. */
    fixed: jsonb().notNull().default({}),
    error: text(),
    startedAt: timestamp({ withTimezone: true }).notNull(),
    finishedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("reconciliation_runs_workspace_idx").on(
      table.workspaceId,
      table.finishedAt,
    ),
  ],
);

export type Commission = typeof commissions.$inferSelect;
export type LedgerEntry = typeof ledgerEntries.$inferSelect;
export type ReconciliationRun = typeof reconciliationRuns.$inferSelect;
