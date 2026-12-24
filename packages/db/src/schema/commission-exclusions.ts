import {
  boolean,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { affiliates } from "./affiliates.ts";
import { organization } from "./auth.ts";
import { referrals } from "./tracking.ts";

/** Final decisions that have no commission row, including sales first seen
 * during repair. A corrected referral can earn for a different affiliate. */
export const commissionExclusions = pgTable(
  "commission_exclusions",
  {
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    livemode: boolean().notNull(),
    referralId: uuid()
      .notNull()
      .references(() => referrals.id, { onDelete: "restrict" }),
    affiliateId: uuid()
      .notNull()
      .references(() => affiliates.id, { onDelete: "restrict" }),
    paymentKey: text().notNull(),
    reason: text({
      enum: ["affiliate_inactive", "not_commissionable"],
    }).notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: "commission_exclusions_key",
      columns: [table.referralId, table.affiliateId, table.paymentKey],
    }),
  ],
);
