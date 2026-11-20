import {
  type Database,
  oauthClient,
  oauthConsent,
  oauthRefreshToken,
  user,
} from "@dop/db";
import { and, desc, eq, max, sql } from "drizzle-orm";

/**
 * An agent someone connected to a workspace with OAuth ("Connect" in
 * Claude.ai or ChatGPT, see auth/agent-oauth.ts): one per agent, person and
 * workspace, as the consent they gave is stored.
 */
export type AgentConnection = {
  id: string;
  /** The name the agent registered itself with; anyone can pick any. */
  name: string | null;
  /** Where it sends people back to, which its name can't fake. */
  redirectHost: string | null;
  connectedAt: Date;
  /** When it last signed in or refreshed its hour-long access. */
  lastActiveAt: Date;
  user: { id: string; name: string; email: string };
};

function hostOf(uris: string[]): string | null {
  const [first] = uris;
  if (!first) return null;
  try {
    return new URL(first).host || first;
  } catch {
    return first;
  }
}

/**
 * The workspace's connected agents, most recently active first; only
 * `userId`'s own when given.
 */
export async function listAgentConnections(
  db: Database,
  input: { workspaceId: string; userId?: string | undefined },
): Promise<AgentConnection[]> {
  const lastRefresh = max(oauthRefreshToken.createdAt);
  const lastActive = sql<Date>`coalesce(${lastRefresh}, ${oauthConsent.updatedAt})`;
  const rows = await db
    .select({
      id: oauthConsent.id,
      name: oauthClient.name,
      redirectUris: oauthClient.redirectUris,
      connectedAt: oauthConsent.createdAt,
      lastRefresh,
      updatedAt: oauthConsent.updatedAt,
      user: { id: user.id, name: user.name, email: user.email },
    })
    .from(oauthConsent)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .innerJoin(user, eq(user.id, oauthConsent.userId))
    .leftJoin(
      oauthRefreshToken,
      and(
        eq(oauthRefreshToken.clientId, oauthConsent.clientId),
        eq(oauthRefreshToken.userId, oauthConsent.userId),
        eq(oauthRefreshToken.referenceId, oauthConsent.referenceId),
      ),
    )
    .where(
      and(
        eq(oauthConsent.referenceId, input.workspaceId),
        input.userId ? eq(oauthConsent.userId, input.userId) : undefined,
      ),
    )
    .groupBy(oauthConsent.id, oauthClient.id, user.id)
    .orderBy(desc(lastActive));
  return rows.map(({ redirectUris, lastRefresh: refreshed, ...row }) => ({
    ...row,
    redirectHost: hostOf(redirectUris),
    lastActiveAt: refreshed ? new Date(refreshed) : row.updatedAt,
  }));
}

/**
 * Disconnects an agent: forgets the person's consent and deletes its
 * refresh tokens, so it can't renew its access, and its current access token
 * stops working at once (auth/oauth-token.ts looks for the consent). Only
 * `userId`'s own connection when given. Returns what was revoked, or null
 * when the workspace has no such connection.
 */
export function revokeAgentConnection(
  db: Database,
  input: {
    workspaceId: string;
    connectionId: string;
    userId?: string | undefined;
  },
): Promise<{ clientId: string; userId: string } | null> {
  return db.transaction(async (tx) => {
    const [consent] = await tx
      .select({ clientId: oauthConsent.clientId, userId: oauthConsent.userId })
      .from(oauthConsent)
      .where(
        and(
          eq(oauthConsent.id, input.connectionId),
          eq(oauthConsent.referenceId, input.workspaceId),
          input.userId ? eq(oauthConsent.userId, input.userId) : undefined,
        ),
      );
    if (!consent?.userId) return null;
    const { clientId, userId } = consent;
    await tx
      .delete(oauthRefreshToken)
      .where(
        and(
          eq(oauthRefreshToken.clientId, clientId),
          eq(oauthRefreshToken.userId, userId),
          eq(oauthRefreshToken.referenceId, input.workspaceId),
        ),
      );
    await tx
      .delete(oauthConsent)
      .where(
        and(
          eq(oauthConsent.clientId, clientId),
          eq(oauthConsent.userId, userId),
          eq(oauthConsent.referenceId, input.workspaceId),
        ),
      );
    return { clientId, userId };
  });
}

/**
 * Whether the person still lets this agent into the workspace, for a token
 * issued at `issuedAt` (epoch seconds); checked on every call so a revoked
 * agent's access token stops working at once. A token issued before the
 * current consent was given belongs to an earlier, disconnected connection,
 * so reconnecting the same agent never revives it.
 */
export async function hasAgentConsent(
  db: Database,
  input: {
    clientId: string;
    userId: string;
    workspaceId: string;
    issuedAt: number;
  },
): Promise<boolean> {
  const [row] = await db
    .select({ createdAt: oauthConsent.createdAt })
    .from(oauthConsent)
    .where(
      and(
        eq(oauthConsent.clientId, input.clientId),
        eq(oauthConsent.userId, input.userId),
        eq(oauthConsent.referenceId, input.workspaceId),
      ),
    )
    .limit(1);
  // `iat` is whole seconds, so compare at that precision: a token issued in
  // the same second as the consent is the one it was given for.
  return (
    row !== undefined &&
    input.issuedAt >= Math.floor(row.createdAt.getTime() / 1000)
  );
}
