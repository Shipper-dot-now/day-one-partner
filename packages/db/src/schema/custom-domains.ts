import { sql } from "drizzle-orm";
import {
  check,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization } from "./auth.ts";

/**
 * A company's own domain for its public sign-up pages, such as
 * `partners.acme.com`: one per workspace, and a hostname belongs to one
 * workspace. It is a custom hostname in our Cloudflare zone, with a route
 * sending it to the dashboard Worker. It serves pages only once Cloudflare
 * has seen the company's CNAME and issued its certificate (`active`).
 */
export const customDomains = pgTable(
  "custom_domains",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** Lowercase, no scheme or path. */
    hostname: text().notNull(),
    status: text({ enum: ["pending", "active"] })
      .notNull()
      .default("pending"),
    /** Cloudflare's ids, to check and remove what we created there. */
    cloudflareHostnameId: text(),
    cloudflareRouteId: text(),
    /** What Cloudflare last said is still missing; null when nothing is. */
    problem: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    checkedAt: timestamp({ withTimezone: true }),
    activatedAt: timestamp({ withTimezone: true }),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("custom_domains_workspace_key").on(table.workspaceId),
    uniqueIndex("custom_domains_hostname_key").on(table.hostname),
    check(
      "custom_domains_hostname_lowercase",
      sql`${table.hostname} = lower(${table.hostname})`,
    ),
  ],
);

export type CustomDomain = typeof customDomains.$inferSelect;
