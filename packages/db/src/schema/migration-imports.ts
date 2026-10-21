import { sql } from "drizzle-orm";
import {
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type {
  MigrationConfiguration,
  MigrationKind,
  MigrationProgressSummary,
  MigrationRowData,
} from "../migration-types.ts";
import { organization, user } from "./auth.ts";

export const migrationImports = pgTable("migration_imports", {
  id: uuid().primaryKey(),
  workspaceId: text()
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" }),
  requestedByUserId: text()
    .notNull()
    .references(() => user.id, { onDelete: "restrict" }),
  approvedByUserId: text().references(() => user.id, { onDelete: "restrict" }),
  configuration: jsonb().$type<MigrationConfiguration>().notNull(),
  uploads: jsonb()
    .$type<Partial<Record<MigrationKind, string | undefined>>>()
    .notNull(),
  status: text({
    enum: [
      "queued",
      "validating",
      "ready",
      "importing",
      "completed",
      "retrying",
      "failed",
      "blocked",
    ],
  })
    .notNull()
    .default("queued"),
  phase: text({ enum: ["preview", "commit"] })
    .notNull()
    .default("preview"),
  fingerprint: text().notNull(),
  totalRecords: integer().notNull(),
  processedRecords: integer().notNull().default(0),
  committedRecords: integer().notNull().default(0),
  summary: jsonb().$type<MigrationProgressSummary>().notNull(),
  result: jsonb().$type<MigrationProgressSummary>(),
  error: text(),
  attemptId: uuid(),
  queueJobId: uuid(),
  dismissedAt: timestamp({ withTimezone: true }),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});
export const migrationImportRows = pgTable(
  "migration_import_rows",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    importId: uuid()
      .notNull()
      .references(() => migrationImports.id, { onDelete: "cascade" }),
    position: integer().notNull(),
    kind: text({ enum: ["promoters", "customers", "balances"] }).notNull(),
    externalId: text().notNull(),
    data: jsonb().$type<MigrationRowData>().notNull(),
  },
  (table) => [
    uniqueIndex("migration_import_rows_position").on(
      table.importId,
      table.position,
    ),
    uniqueIndex("migration_import_rows_source").on(
      table.importId,
      table.kind,
      table.externalId,
    ),
  ],
);
export const migrationImportKeys = pgTable(
  "migration_import_keys",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    importId: uuid()
      .notNull()
      .references(() => migrationImports.id, { onDelete: "cascade" }),
    key: text().notNull(),
    owner: text().notNull(),
  },
  (table) => [
    uniqueIndex("migration_import_keys_owner").on(table.importId, table.key),
  ],
);
export type MigrationImport = typeof migrationImports.$inferSelect;
export type MigrationImportRow = typeof migrationImportRows.$inferSelect;
