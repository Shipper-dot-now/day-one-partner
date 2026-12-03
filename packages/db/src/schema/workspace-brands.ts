import { sql } from "drizzle-orm";
import { check, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { organization } from "./auth.ts";

/**
 * How a company's public sign-up pages look: its logo and one colour.
 * The logo is small (the application caps it) and kept here as base64, so
 * there is no file store to run; the API serves it as an image.
 */
export const workspaceBrands = pgTable(
  "workspace_brands",
  {
    workspaceId: text()
      .primaryKey()
      .references(() => organization.id, { onDelete: "cascade" }),
    /** `#rrggbb`, lowercase. */
    color: text(),
    logoType: text({ enum: ["image/png", "image/jpeg", "image/webp"] }),
    logoBase64: text(),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    check(
      "workspace_brands_logo_whole",
      sql`(${table.logoType} is null) = (${table.logoBase64} is null)`,
    ),
    check(
      "workspace_brands_color_hex",
      sql`${table.color} is null or ${table.color} ~ '^#[0-9a-f]{6}$'`,
    ),
  ],
);

export type WorkspaceBrand = typeof workspaceBrands.$inferSelect;
