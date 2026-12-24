import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { programs } from "./affiliates.ts";
import { organization } from "./auth.ts";

/**
 * A banner or other file a company shares with its approved affiliates,
 * shown in their portal. The bytes are in `program_file_contents`, so
 * listing files never reads them.
 */
export const programFiles = pgTable(
  "program_files",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    programId: uuid()
      .notNull()
      .references(() => programs.id, { onDelete: "cascade" }),
    /** What affiliates see, such as "Leaderboard banner". */
    name: text().notNull(),
    /** What the download is called. */
    fileName: text().notNull(),
    /** What the file really is, from its bytes. */
    type: text({
      enum: [
        "image/png",
        "image/jpeg",
        "image/webp",
        "image/gif",
        "application/pdf",
        "application/zip",
      ],
    }).notNull(),
    size: integer().notNull(),
    /** In pixels, for images whose header gives it. */
    width: integer(),
    height: integer(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("program_files_program_idx").on(table.programId, table.createdAt),
    index("program_files_workspace_idx").on(table.workspaceId),
    check(
      "program_files_shape_check",
      sql`char_length(${table.name}) between 1 and 100 and char_length(${table.fileName}) between 1 and 120 and ${table.size} between 1 and 5000000`,
    ),
  ],
);

/** A file's bytes, as base64, like a company's logo. */
export const programFileContents = pgTable("program_file_contents", {
  fileId: uuid()
    .primaryKey()
    .references(() => programFiles.id, { onDelete: "cascade" }),
  base64: text().notNull(),
});

export type ProgramFile = typeof programFiles.$inferSelect;
