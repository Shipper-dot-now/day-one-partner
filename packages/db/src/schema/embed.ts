import { sql } from "drizzle-orm";
import {
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { affiliates, programs } from "./affiliates.ts";
import { organization } from "./auth.ts";

/**
 * The secret a company's server signs customer tokens with, so its app can
 * embed the refer-a-friend page. One per program; rotating replaces it.
 * Encrypted by the application before it reaches this table.
 */
export const programEmbedSecrets = pgTable(
  "program_embed_secrets",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    programId: uuid()
      .notNull()
      .references(() => programs.id, { onDelete: "cascade" }),
    secretCiphertext: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("program_embed_secrets_program_key").on(table.programId),
  ],
);

/**
 * Which affiliate a company's own customer is, by the customer's id in the
 * company's app. Keeps the same affiliate if the customer changes email.
 */
export const embedIdentities = pgTable(
  "embed_identities",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    programId: uuid()
      .notNull()
      .references(() => programs.id, { onDelete: "cascade" }),
    /** The customer's id in the company's app (the token's `sub`). */
    externalId: text().notNull(),
    affiliateId: uuid()
      .notNull()
      .references(() => affiliates.id, { onDelete: "cascade" }),
    /**
     * When the account's owner agreed to this link. Set at once for accounts
     * the embed created (or that had already joined); null when the company
     * named the email of an existing account, until its owner accepts in
     * their portal, since a company could name anyone's address.
     */
    confirmedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("embed_identities_program_external_key").on(
      table.programId,
      table.externalId,
    ),
    index("embed_identities_affiliate_idx").on(table.affiliateId),
  ],
);

export type ProgramEmbedSecret = typeof programEmbedSecrets.$inferSelect;
export type EmbedIdentity = typeof embedIdentities.$inferSelect;
