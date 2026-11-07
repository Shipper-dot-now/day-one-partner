import { sql } from "drizzle-orm";
import {
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { affiliates } from "./affiliates.ts";
import { organization, user } from "./auth.ts";
import {
  commissionRuleChecks,
  commissionRuleColumns,
} from "./commission-rule-columns.ts";

/**
 * An affiliate's custom rate: a commission rule that replaces their
 * program's for the commissions they earn from now on. Earned commissions
 * keep the rule they were worked out with (`commissions.rule`).
 */
export const affiliateCommissionRules = pgTable(
  "affiliate_commission_rules",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    affiliateId: uuid()
      .notNull()
      .references(() => affiliates.id, { onDelete: "cascade" }),
    ...commissionRuleColumns(),
    /** Null when an import set it, or the person who did has left. */
    updatedByUserId: text().references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("affiliate_commission_rules_affiliate_key").on(
      table.affiliateId,
    ),
    index("affiliate_commission_rules_workspace_idx").on(table.workspaceId),
    ...commissionRuleChecks("affiliate_commission_rules", table),
  ],
);

export type AffiliateCommissionRule =
  typeof affiliateCommissionRules.$inferSelect;
