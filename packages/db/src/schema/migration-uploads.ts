import { sql } from "drizzle-orm";
import {
  bigint,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { MigrationRawRow } from "../migration-types.ts";
import { organization, user } from "./auth.ts";

export const migrationUploads = pgTable("migration_uploads", {
  id: uuid().primaryKey().default(sql`uuidv7()`),
  workspaceId: text()
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" }),
  createdByUserId: text()
    .notNull()
    .references(() => user.id, { onDelete: "restrict" }),
  kind: text({ enum: ["promoters", "customers", "balances"] }).notNull(),
  source: text({
    enum: ["tolt", "rewardful", "firstpromoter", "dub"],
  }).notNull(),
  format: text({ enum: ["csv", "json"] }).notNull(),
  filename: text().notNull(),
  size: bigint({ mode: "number" }).notNull(),
  status: text({
    enum: [
      "uploading",
      "queued",
      "reading",
      "ready",
      "retrying",
      "failed",
      "blocked",
    ],
  })
    .notNull()
    .default("uploading"),
  nextPart: integer().notNull().default(0),
  bytes: bigint({ mode: "number" }).notNull().default(0),
  records: integer().notNull().default(0),
  headers: text().array().notNull().default([]),
  error: text(),
  attemptId: uuid(),
  queueJobId: uuid(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});
export const migrationUploadChunks = pgTable(
  "migration_upload_chunks",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    uploadId: uuid()
      .notNull()
      .references(() => migrationUploads.id, { onDelete: "cascade" }),
    part: integer().notNull(),
    data: text().notNull(),
    checksum: text().notNull(),
  },
  (table) => [
    uniqueIndex("migration_upload_chunks_part").on(table.uploadId, table.part),
  ],
);
export type MigrationUpload = typeof migrationUploads.$inferSelect;
export const migrationUploadRows = pgTable(
  "migration_upload_rows",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    uploadId: uuid()
      .notNull()
      .references(() => migrationUploads.id, { onDelete: "cascade" }),
    position: integer().notNull(),
    data: jsonb().$type<MigrationRawRow>().notNull(),
  },
  (table) => [
    uniqueIndex("migration_upload_rows_position").on(
      table.uploadId,
      table.position,
    ),
  ],
);
