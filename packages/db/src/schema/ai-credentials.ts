import { sql } from "drizzle-orm";
import {
  boolean,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization, user } from "./auth.ts";

export const AI_PROVIDERS = ["anthropic", "openai", "openrouter"] as const;
export const aiCredentials = pgTable(
  "ai_credentials",
  {
    id: uuid().primaryKey().default(sql`uuidv7()`),
    workspaceId: text()
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    provider: text({ enum: AI_PROVIDERS }).notNull(),
    apiKeyCiphertext: text().notNull(),
    isDefault: boolean().notNull().default(false),
    connectedByUserId: text()
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    verifiedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("ai_credentials_workspace_provider").on(
      table.workspaceId,
      table.provider,
    ),
    uniqueIndex("ai_credentials_workspace_default")
      .on(table.workspaceId)
      .where(sql`${table.isDefault}`),
  ],
);
