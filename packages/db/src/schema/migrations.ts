import { sql } from "drizzle-orm";
import {
  boolean,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";

export const migrationRecords = pgTable(
  "migration_records",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    source: text().notNull(),
    sourceAccount: text().notNull(),
    livemode: boolean().notNull(),
    kind: text({
      enum: [
        "program",
        "promoter",
        "customer",
        "balance",
        "balance_reversal",
        "balance_release",
        "customer_review",
      ],
    }).notNull(),
    externalId: text().notNull(),
    targetId: text().notNull(),
    fingerprint: text().notNull(),
    createdByUserId: text().references(() => user.id, { onDelete: "restrict" }),
    note: text(),
    sourceCampaign: text(),
    legacyLinks: text().array().notNull().default([]),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("migration_records_source_key").on(
      table.workspaceId,
      table.source,
      table.sourceAccount,
      table.kind,
      table.externalId,
    ),
  ],
);

export const migrationRuns = pgTable(
  "migration_runs",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    requestedByUserId: text()
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    fingerprint: text().notNull(),
    source: text().notNull(),
    sourceAccount: text().notNull(),
    programId: uuid().notNull(),
    summary: jsonb()
      .$type<{
        promoters: number;
        customers: number;
        balances: number;
        skipped: number;
      }>()
      .notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("migration_runs_fingerprint_key").on(
      table.workspaceId,
      table.fingerprint,
    ),
  ],
);
