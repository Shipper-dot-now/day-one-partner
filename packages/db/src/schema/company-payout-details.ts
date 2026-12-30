import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";
import { PROFILE_METHODS } from "./payouts.ts";

/**
 * What one company may use to pay one person. Read it only through
 * visiblePayoutDetails: the person's own payout profile once they've agreed
 * to this company, otherwise whatever this company imported itself. Neither
 * ever reaches another company.
 */
export const companyPayoutDetails = pgTable(
  "company_payout_details",
  {
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** Where the company's old affiliate platform paid them; all or none. */
    importedMethod: text({ enum: PROFILE_METHODS }),
    importedEmail: text(),
    importedAccountName: text(),
    /**
     * When the person joined the company themselves or accepted it, which
     * shares their own payout profile with it. Null while the company has
     * only named their email, since anyone could.
     */
    sharedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.userId] }),
    index("company_payout_details_user_idx").on(table.userId),
    check(
      "company_payout_details_imported_check",
      sql`num_nulls(${table.importedMethod}, ${table.importedEmail}, ${table.importedAccountName}) in (0, 3)`,
    ),
    check(
      "company_payout_details_length_check",
      sql`char_length(${table.importedEmail}) between 3 and 254 and char_length(${table.importedAccountName}) between 1 and 100`,
    ),
  ],
);
