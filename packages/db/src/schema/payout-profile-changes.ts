import { sql } from "drizzle-orm";
import { check, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { user } from "./auth.ts";
import { PROFILE_METHODS } from "./payouts.ts";

/**
 * A change to where an affiliate is paid, waiting for the code emailed to
 * them: so someone who gets into their account can't quietly send their
 * money elsewhere. One per person; asking again replaces it.
 */
export const payoutProfileChanges = pgTable(
  "payout_profile_changes",
  {
    userId: text()
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    method: text({ enum: PROFILE_METHODS }).notNull(),
    email: text().notNull(),
    accountName: text().notNull(),
    /** A keyed hash of the code; the code itself is only in the email. */
    codeHash: text().notNull(),
    attempts: integer().notNull().default(0),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "payout_profile_changes_length_check",
      sql`char_length(${table.email}) between 3 and 254 and char_length(${table.accountName}) between 1 and 100`,
    ),
  ],
);
