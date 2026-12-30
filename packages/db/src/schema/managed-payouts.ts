import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";
import { payouts } from "./payouts.ts";

/**
 * Managed payouts: the hosted service pays promoters for the company, in
 * their country, with their tax form on file. Only the tables live here;
 * the service itself is a separate package an install may add (see
 * docs/payouts.md, "Managed payouts"). Without it these stay empty.
 */

/**
 * A promoter's account with the payout service, one per person and mode:
 * every company that pays them through it uses the same one. `active`
 * means the service says it can receive money now.
 */
export const managedPayoutRecipients = pgTable(
  "managed_payout_recipients",
  {
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    livemode: boolean().notNull(),
    /** The service's id for their account. */
    externalId: text().notNull(),
    /** ISO 3166-1 alpha-2, as they chose it. */
    country: text().notNull(),
    status: text({ enum: ["onboarding", "active", "restricted"] })
      .notNull()
      .default("onboarding"),
    /** What the service still needs from them, in words, if anything. */
    requirements: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.livemode] }),
    uniqueIndex("managed_payout_recipients_external_key").on(table.externalId),
  ],
);

export const TAX_FORM_TYPES = ["W-9", "W-8BEN", "W-8BEN-E"] as const;

/**
 * A tax form a promoter signed. One is on file per person at a time; a new
 * one supersedes it. The form's contents are encrypted by the application
 * (they hold a tax id); only what's needed to decide and show is in clear.
 */
export const managedPayoutTaxForms = pgTable(
  "managed_payout_tax_forms",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    formType: text({ enum: TAX_FORM_TYPES }).notNull(),
    status: text({ enum: ["on_file", "superseded"] })
      .notNull()
      .default("on_file"),
    /** The name as signed, for the company's and our records. */
    legalName: text().notNull(),
    /** Where they're a tax resident (ISO 3166-1 alpha-2). */
    country: text().notNull(),
    /** The tax id's last four characters, when one was given. */
    taxIdLast4: text(),
    signedAt: timestamp({ withTimezone: true }).notNull(),
    /** When it stops being valid; null for one that doesn't expire. */
    expiresAt: timestamp({ withTimezone: true }),
    /** JSON of the whole form, encrypted. */
    payloadCiphertext: text().notNull(),
    supersededAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    uniqueIndex("managed_payout_tax_forms_on_file_key")
      .on(table.userId)
      .where(sql`${table.status} = 'on_file'`),
    check(
      "managed_payout_tax_forms_status_check",
      sql`(${table.status} = 'superseded') = (${table.supersededAt} is not null)`,
    ),
  ],
);

/**
 * The company's money for one send, in one currency: what it was charged
 * (the payouts plus the service's fee) before any promoter is paid from it.
 */
export const managedPayoutFundings = pgTable(
  "managed_payout_fundings",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    livemode: boolean().notNull(),
    /** The payouts' send key (payouts.send_key). */
    sendKey: text().notNull(),
    currency: text().notNull(),
    /** What the promoters are paid, minor units. */
    amount: bigint({ mode: "bigint" }).notNull(),
    fee: bigint({ mode: "bigint" }).notNull(),
    /** The service's id for the charge, once it's asked for. */
    externalId: text(),
    status: text({
      enum: ["pending", "processing", "succeeded", "failed"],
    })
      .notNull()
      .default("pending"),
    failureReason: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("managed_payout_fundings_send_key").on(
      table.sendKey,
      table.currency,
    ),
    index("managed_payout_fundings_workspace_idx").on(
      table.workspaceId,
      table.livemode,
    ),
    check(
      "managed_payout_fundings_amount_check",
      sql`${table.amount} > 0 and ${table.fee} >= 0`,
    ),
  ],
);

/**
 * What the company paid the service, per payout: its fee, and anything
 * given back. Append-only, each entry under its own key, so repeating a
 * step never charges or refunds twice. Separate from promoters' ledger:
 * none of it is a promoter's money.
 */
export const managedPayoutEntries = pgTable(
  "managed_payout_entries",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    livemode: boolean().notNull(),
    fundingId: uuid()
      .notNull()
      .references(() => managedPayoutFundings.id, { onDelete: "restrict" }),
    payoutId: uuid()
      .notNull()
      .references(() => payouts.id, { onDelete: "restrict" }),
    /**
     * fee: the service's fee for this payout; fee_refund and
     * amount_refund: given back to the company for a payout never paid.
     */
    kind: text({ enum: ["fee", "fee_refund", "amount_refund"] }).notNull(),
    /** Minor units, always positive; the kind says which way. */
    amount: bigint({ mode: "bigint" }).notNull(),
    currency: text().notNull(),
    idempotencyKey: text().notNull(),
    /** The service's id for a refund, when there is one. */
    externalId: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("managed_payout_entries_key").on(table.idempotencyKey),
    index("managed_payout_entries_payout_idx").on(table.payoutId),
    check("managed_payout_entries_amount_check", sql`${table.amount} >= 0`),
  ],
);

export type ManagedPayoutRecipient =
  typeof managedPayoutRecipients.$inferSelect;
export type ManagedPayoutTaxForm = typeof managedPayoutTaxForms.$inferSelect;
export type ManagedPayoutFunding = typeof managedPayoutFundings.$inferSelect;
export type ManagedPayoutEntry = typeof managedPayoutEntries.$inferSelect;
