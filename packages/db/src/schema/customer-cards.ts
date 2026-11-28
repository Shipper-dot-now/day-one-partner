import {
  boolean,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { organization } from "./auth.ts";

/**
 * Which card each Stripe customer paid with, as a keyed hash of Stripe's
 * card fingerprint (the same for a card whoever's account it's on, never
 * the card number). Several of one affiliate's customers on one card is
 * how one person posing as several customers shows up.
 */
export const customerCards = pgTable(
  "customer_cards",
  {
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    livemode: boolean().notNull(),
    stripeCustomerId: text().notNull(),
    cardHash: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      columns: [
        table.workspaceId,
        table.livemode,
        table.stripeCustomerId,
        table.cardHash,
      ],
    }),
    index("customer_cards_card_idx").on(
      table.workspaceId,
      table.livemode,
      table.cardHash,
    ),
  ],
);

export type CustomerCard = typeof customerCards.$inferSelect;
