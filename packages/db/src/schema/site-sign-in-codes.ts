import {
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { organization } from "./auth.ts";

/**
 * The code an affiliate types to sign in to one company's branded portal,
 * on that company's own domain (docs/custom-domains.md). One per company
 * and email: asking again replaces it. Only a keyed hash is kept.
 */
export const siteSignInCodes = pgTable(
  "site_sign_in_codes",
  {
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** Lowercase. */
    email: text().notNull(),
    codeHash: text().notNull(),
    attempts: integer().notNull().default(0),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.email] })],
);

export type SiteSignInCode = typeof siteSignInCodes.$inferSelect;
