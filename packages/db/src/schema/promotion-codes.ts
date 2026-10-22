import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { affiliates, programs } from "./affiliates.ts";
import { organization } from "./auth.ts";

/** Ownership is permanent. Disabling ends new attribution without changing history. */
export const promotionCodeAssignments = pgTable(
  "promotion_code_assignments",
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
    stripeAccountId: text().notNull(),
    livemode: boolean().notNull(),
    stripePromotionCodeId: text().notNull(),
    code: text().notNull(),
    assignedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    disabledAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    uniqueIndex("promotion_code_assignments_owner_key").on(
      table.workspaceId,
      table.stripeAccountId,
      table.livemode,
      table.stripePromotionCodeId,
    ),
    index("promotion_code_assignments_affiliate_idx").on(
      table.workspaceId,
      table.affiliateId,
    ),
    check(
      "promotion_code_assignments_dates_check",
      sql`${table.disabledAt} is null or ${table.disabledAt} >= ${table.assignedAt}`,
    ),
  ],
);

export type PromotionCodeAssignment =
  typeof promotionCodeAssignments.$inferSelect;
