import { createHash, randomBytes } from "node:crypto";
import { apiKeys, type Database, organization, user } from "@dop/db";
import { and, count, desc, eq, isNull, lt, or } from "drizzle-orm";

/** Recognisable in a config file or a leaked log, like Stripe's sk_ keys. */
export const API_KEY_PREFIX = "dop_api_";

/** Enough for every agent and script a company runs, few enough to review. */
export const MAX_KEYS_PER_WORKSPACE = 25;

/** How stale "last used" may get before a request refreshes it. */
const LAST_USED_PRECISION_MS = 5 * 60_000;

/**
 * Keys are 32 random bytes, so a fast unsalted hash is enough: nobody can
 * guess one to look up, and the lookup must be a single indexed match.
 */
export function hashApiKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

export type ApiKeySummary = {
  id: string;
  name: string;
  start: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  createdBy: { name: string; email: string };
};

const summary = {
  id: apiKeys.id,
  name: apiKeys.name,
  start: apiKeys.start,
  createdAt: apiKeys.createdAt,
  lastUsedAt: apiKeys.lastUsedAt,
  createdBy: { name: user.name, email: user.email },
};

export function listApiKeys(
  db: Database,
  workspaceId: string,
): Promise<ApiKeySummary[]> {
  return db
    .select(summary)
    .from(apiKeys)
    .innerJoin(user, eq(user.id, apiKeys.createdByUserId))
    .where(eq(apiKeys.workspaceId, workspaceId))
    .orderBy(desc(apiKeys.createdAt));
}

/**
 * Makes a key that acts as `creator` in the workspace. Returns the key in
 * plain text this once, or null when the workspace already has the most
 * keys allowed.
 */
export function createApiKey(
  db: Database,
  input: {
    workspaceId: string;
    creator: { id: string; name: string; email: string };
    name: string;
  },
): Promise<{ key: string; apiKey: ApiKeySummary } | null> {
  const key = `${API_KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
  return db.transaction(async (tx) => {
    // Holds other creates in this workspace until this one commits, so two
    // at once can't both pass the count.
    await tx
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.id, input.workspaceId))
      .for("update");
    const [{ total } = { total: 0 }] = await tx
      .select({ total: count() })
      .from(apiKeys)
      .where(eq(apiKeys.workspaceId, input.workspaceId));
    if (total >= MAX_KEYS_PER_WORKSPACE) return null;
    const [row] = await tx
      .insert(apiKeys)
      .values({
        workspaceId: input.workspaceId,
        createdByUserId: input.creator.id,
        name: input.name,
        start: key.slice(0, API_KEY_PREFIX.length + 4),
        keyHash: hashApiKey(key),
      })
      .returning();
    if (!row) throw new Error("API key insert returned no row");
    const { name, email } = input.creator;
    return {
      key,
      apiKey: {
        id: row.id,
        name: row.name,
        start: row.start,
        createdAt: row.createdAt,
        lastUsedAt: row.lastUsedAt,
        createdBy: { name, email },
      },
    };
  });
}

/** Deletes the key; false when the workspace has no such key. */
export async function revokeApiKey(
  db: Database,
  input: { workspaceId: string; apiKeyId: string },
): Promise<boolean> {
  const deleted = await db
    .delete(apiKeys)
    .where(
      and(
        eq(apiKeys.id, input.apiKeyId),
        eq(apiKeys.workspaceId, input.workspaceId),
      ),
    )
    .returning({ id: apiKeys.id });
  return deleted.length > 0;
}

export type ApiKeyCaller = {
  apiKey: { id: string; workspaceId: string };
  user: typeof user.$inferSelect;
};

/**
 * The key's workspace and the member it acts as; null for a key that
 * doesn't exist (never made, or revoked). Notes when it was used, to the
 * nearest few minutes, so the dashboard can show stale keys.
 */
export async function resolveApiKey(
  db: Database,
  key: string,
  now: Date,
): Promise<ApiKeyCaller | null> {
  if (!key.startsWith(API_KEY_PREFIX)) return null;
  const [row] = await db
    .select({ apiKey: apiKeys, user })
    .from(apiKeys)
    .innerJoin(user, eq(user.id, apiKeys.createdByUserId))
    .where(eq(apiKeys.keyHash, hashApiKey(key)));
  if (!row) return null;
  const { apiKey } = row;
  if (
    !apiKey.lastUsedAt ||
    now.getTime() - apiKey.lastUsedAt.getTime() > LAST_USED_PRECISION_MS
  ) {
    await db
      .update(apiKeys)
      .set({ lastUsedAt: now })
      .where(
        and(
          eq(apiKeys.id, apiKey.id),
          or(
            isNull(apiKeys.lastUsedAt),
            lt(
              apiKeys.lastUsedAt,
              new Date(now.getTime() - LAST_USED_PRECISION_MS),
            ),
          ),
        ),
      );
  }
  return {
    apiKey: { id: apiKey.id, workspaceId: apiKey.workspaceId },
    user: row.user,
  };
}
