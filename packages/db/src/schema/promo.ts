import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { programs } from "./affiliates.ts";
import { organization } from "./auth.ts";

/**
 * A ready-made post a company writes for its promoters to share. `{link}`
 * in the body becomes each promoter's own referral link.
 */
export const programPosts = pgTable(
  "program_posts",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    programId: uuid()
      .notNull()
      .references(() => programs.id, { onDelete: "cascade" }),
    title: text().notNull(),
    body: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index("program_posts_program_idx").on(table.programId, table.createdAt),
    check(
      "program_posts_length_check",
      sql`char_length(${table.title}) between 1 and 100 and char_length(${table.body}) between 1 and 2000`,
    ),
  ],
);

export type ProgramPost = typeof programPosts.$inferSelect;
