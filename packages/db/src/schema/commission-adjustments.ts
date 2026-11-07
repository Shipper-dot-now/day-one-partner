import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";
import { commissions, ledgerEntries } from "./commissions.ts";

/**
 * Who changed a commission by hand, and why. The money itself is the
 * `adjustment` ledger entry this row points to (one each); this keeps the
 * reason and the person, which the ledger has no place for. The id is the
 * one the company's request carried, so a retried request finds its first
 * answer instead of adjusting twice.
 */
export const commissionAdjustments = pgTable(
  "commission_adjustments",
  {
    id: uuid().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    commissionId: uuid()
      .notNull()
      .references(() => commissions.id, { onDelete: "restrict" }),
    ledgerEntryId: uuid()
      .notNull()
      .references(() => ledgerEntries.id, { onDelete: "restrict" }),
    /** The signed change, as the ledger entry has it. */
    amount: bigint({ mode: "bigint" }).notNull(),
    currency: text().notNull(),
    reason: text().notNull(),
    createdByUserId: text().references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("commission_adjustments_ledger_entry_key").on(
      table.ledgerEntryId,
    ),
    index("commission_adjustments_commission_idx").on(table.commissionId),
    check(
      "commission_adjustments_amount_check",
      sql`${table.amount} <> 0 and ${table.currency} ~ '^[A-Z]{3}$'`,
    ),
    check(
      "commission_adjustments_reason_check",
      sql`char_length(${table.reason}) between 1 and 500`,
    ),
  ],
);

export type CommissionAdjustment = typeof commissionAdjustments.$inferSelect;
