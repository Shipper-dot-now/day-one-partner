import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { SourceRecord } from "../connector-types.ts";
import type { MigrationRawRow, MigrationSource } from "../migration-types.ts";
import { organization, user } from "./auth.ts";

export type ConnectorTask = {
  resource: string;
  cursor: string | null;
  parentId?: string;
  context?: MigrationRawRow;
};
export const migrationConnectors = pgTable(
  "migration_connectors",
  {
    id: uuid().primaryKey(),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    requestedByUserId: text()
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    approvedByUserId: text().references(() => user.id, {
      onDelete: "restrict",
    }),
    source: text().$type<MigrationSource>().notNull(),
    sourceAccount: text(),
    encryptedCredentials: text(),
    stripeConnectionId: uuid().notNull(),
    stripeAccountId: text(),
    livemode: boolean().notNull(),
    status: text({
      enum: [
        "discovering",
        "ready",
        "switching",
        "completed",
        "attention",
        "failed",
        "cancelled",
      ],
    })
      .notNull()
      .default("discovering"),
    phase: text({
      enum: [
        "discover",
        "reconcile",
        "prepare",
        "programs",
        "promoters",
        "codes",
        "customers",
        "balances",
        "billing",
        "activate",
        "finish",
      ],
    })
      .notNull()
      .default("discover"),
    tasks: jsonb().$type<ConnectorTask[]>().notNull().default([]),
    step: integer().notNull().default(0),
    cursor: text(),
    queueJobId: uuid(),
    fingerprint: text(),
    approvedFingerprint: text(),
    /**
     * Chosen at the switch: whether affiliates of the programs it imports are
     * emailed when they earn. Off to try an import out quietly.
     */
    commissionEmails: boolean().notNull().default(true),
    /**
     * How many times the imported balances were updated to the import's
     * current rules; each update's entries are keyed by it.
     */
    balancesRevision: integer().notNull().default(0),
    cutoverAt: timestamp({ withTimezone: true }),
    sourceStoppedAt: timestamp({ withTimezone: true }),
    sourceStoppedByUserId: text().references(() => user.id, {
      onDelete: "restrict",
    }),
    /**
     * When its affiliates were emailed their new dashboard link (one email
     * per person, sent once per source account), and by whom.
     */
    affiliatesToldAt: timestamp({ withTimezone: true }),
    affiliatesToldByUserId: text().references(() => user.id, {
      onDelete: "restrict",
    }),
    error: text(),
    dismissedAt: timestamp({ withTimezone: true }),
    notifiedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("migration_connectors_workspace").on(t.workspaceId, t.createdAt),
  ],
);
export const migrationConnectorRecords = pgTable(
  "migration_connector_records",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    connectorId: uuid()
      .notNull()
      .references(() => migrationConnectors.id, { onDelete: "cascade" }),
    kind: text().$type<SourceRecord["kind"]>().notNull(),
    externalId: text().notNull(),
    programKey: text().notNull(),
    data: jsonb().$type<SourceRecord>().notNull(),
    sourceFingerprint: text().notNull().default(""),
    confirmedAttribution: text({ enum: ["first_click", "last_click"] }),
    destinationFingerprint: text(),
    destinationId: uuid(),
    seen: boolean().notNull().default(true),
    processed: boolean().notNull().default(false),
    issues: text().array().notNull().default([]),
  },
  (t) => [
    uniqueIndex("migration_connector_records_key").on(
      t.connectorId,
      t.kind,
      t.externalId,
      t.programKey,
    ),
    index("migration_connector_records_batch").on(t.connectorId, t.kind, t.id),
  ],
);
export type MigrationConnector = typeof migrationConnectors.$inferSelect;
export type MigrationConnectorRecord =
  typeof migrationConnectorRecords.$inferSelect;
