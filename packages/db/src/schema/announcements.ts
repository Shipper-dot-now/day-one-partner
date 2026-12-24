import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { programs } from "./affiliates.ts";
import { organization, user } from "./auth.ts";

/**
 * A message a company emailed to its approved affiliates: all of them, or
 * one program's. Kept so the company sees what it sent, and to whom.
 */
export const announcements = pgTable(
  "announcements",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** Null: every program's affiliates. */
    programId: uuid().references(() => programs.id, { onDelete: "cascade" }),
    subject: text().notNull(),
    /** Plain text; blank lines separate paragraphs. */
    body: text().notNull(),
    /** How many people it went to, counted when it was sent. */
    recipients: integer().notNull(),
    sentByUserId: text().references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("announcements_workspace_idx").on(table.workspaceId, table.createdAt),
    check(
      "announcements_text_check",
      sql`length(${table.subject}) between 1 and 150 and length(${table.body}) between 1 and 10000 and ${table.recipients} >= 0`,
    ),
  ],
);

/**
 * Whether one person gets a company's announcements, and the secret in
 * their "stop these emails" link. A row is made the first time they're
 * sent one; `stoppedAt` set means they asked for no more.
 */
export const announcementSubscriptions = pgTable(
  "announcement_subscriptions",
  {
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    token: text().notNull(),
    stoppedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.userId] }),
    uniqueIndex("announcement_subscriptions_token_key").on(table.token),
  ],
);

export type Announcement = typeof announcements.$inferSelect;
