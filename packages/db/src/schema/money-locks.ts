import { pgTable, text } from "drizzle-orm/pg-core";
import { organization } from "./auth.ts";

/**
 * One row per workspace, locked by lockWorkspaceMoney. A row lock rather
 * than an advisory lock, because connection poolers such as Cloudflare
 * Hyperdrive don't support advisory locks.
 */
export const moneyLocks = pgTable("money_locks", {
  workspaceId: text()
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
});
