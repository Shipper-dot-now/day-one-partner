import { sql } from "drizzle-orm";
import {
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";

/**
 * Keys for calling a workspace's API without a browser: AI agents through
 * the MCP server, and companies' own scripts. A key acts as the member who
 * created it, with their current role, and only in its own workspace; it
 * stops working when they leave. Only a SHA-256 hash of the key is kept:
 * the key itself is shown once, when it's created. Revoking deletes the row.
 */
export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    createdByUserId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** What the key is for, such as "Claude Code"; set by its creator. */
    name: text().notNull(),
    /** The key's first characters, so people can tell their keys apart. */
    start: text().notNull(),
    keyHash: text().notNull(),
    lastUsedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("api_keys_key_hash_key").on(table.keyHash),
    index("api_keys_workspace_idx").on(table.workspaceId),
  ],
);

export type ApiKey = typeof apiKeys.$inferSelect;
