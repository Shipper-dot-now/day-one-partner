import { type Database, user } from "@dop/db";
import { eq } from "drizzle-orm";
import { createLocalJWKSet, type JSONWebKeySet, jwtVerify } from "jose";
import { mcpResource, WORKSPACE_CLAIM } from "./agent-oauth.ts";
import type { Auth } from "./auth.ts";

export type AgentTokenCaller = {
  user: typeof user.$inferSelect;
  workspaceId: string;
  /** The agent the person approved, for its own rate limit. */
  clientId: string;
};

/**
 * The person and workspace behind an agent's OAuth access token (see
 * agent-oauth.ts), or null for a token that isn't one of ours, has expired,
 * or wasn't issued for the MCP server.
 *
 * The signing keys are read from the database on each call rather than
 * fetched from /jwks and cached: a Worker can't reuse a fetch begun by
 * another request, and this is a single indexed read.
 */
export async function verifyAgentToken(
  { auth, db, webUrl }: { auth: Auth; db: Database; webUrl: string },
  token: string,
): Promise<AgentTokenCaller | null> {
  const [jwks, context] = await Promise.all([
    auth.api.getJwks() as Promise<JSONWebKeySet>,
    auth.$context,
  ]);
  let payload: Record<string, unknown>;
  try {
    ({ payload } = await jwtVerify(token, createLocalJWKSet(jwks), {
      issuer: context.baseURL,
      audience: mcpResource(webUrl),
    }));
  } catch {
    return null;
  }
  const workspaceId = payload[WORKSPACE_CLAIM];
  const clientId = payload.azp ?? payload.client_id;
  if (
    typeof payload.sub !== "string" ||
    typeof workspaceId !== "string" ||
    typeof clientId !== "string"
  ) {
    return null;
  }
  const [row] = await db.select().from(user).where(eq(user.id, payload.sub));
  return row?.emailVerified ? { user: row, workspaceId, clientId } : null;
}
