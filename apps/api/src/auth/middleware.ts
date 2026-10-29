import { type Database, member } from "@dop/db";
import { and, eq } from "drizzle-orm";
import { createMiddleware } from "hono/factory";
import type {
  AppEnv,
  SignedInEnv,
  WorkspaceEnv,
  WorkspaceRole,
} from "../context.ts";
import type { Auth } from "./auth.ts";

/**
 * Attaches the caller's Better Auth session (or null) to every request. A
 * session whose email isn't confirmed yet counts as none: new accounts get
 * one only after entering the emailed code, and an older one is sent to
 * confirm before using anything.
 */
export const session = (auth: Auth) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const current = await auth.api.getSession({ headers: c.req.raw.headers });
    c.set("session", current?.user.emailVerified ? current : null);
    c.set("bearer", null);
    await next();
  });

/** Rejects anonymous callers; for routes that aren't tied to a workspace. */
export const requireUser = createMiddleware<SignedInEnv>(async (c, next) => {
  const current = c.get("session");
  if (!current) return c.json({ error: "unauthenticated" }, 401);
  c.set("session", current);
  await next();
});

/** Roles held by a user in a workspace; empty if they are not a member. */
export async function workspaceRoles(
  db: Database,
  workspaceId: string,
  userId: string,
): Promise<WorkspaceRole[]> {
  const [membership] = await db
    .select({ role: member.role })
    .from(member)
    .where(
      and(eq(member.organizationId, workspaceId), eq(member.userId, userId)),
    );
  // Better Auth stores multiple roles as a comma-separated list.
  return (membership?.role.split(",") ?? []).filter(isWorkspaceRole);
}

/**
 * Guards /v1/workspaces/:workspaceId routes. Non-members get 404, not 403,
 * so the API never confirms that someone else's workspace exists.
 */
export const requireWorkspace = (
  db: Database,
  allowed: readonly WorkspaceRole[],
) =>
  createMiddleware<WorkspaceEnv>(async (c, next) => {
    const current = c.get("session");
    if (!current) return c.json({ error: "unauthenticated" }, 401);

    const workspaceId = c.req.param("workspaceId") ?? "";
    // workspaceSession already refuses a credential outside its
    // workspace; this keeps that true for any route mounted another way.
    const bearer = c.get("bearer");
    if (bearer && bearer.workspaceId !== workspaceId) {
      return c.json({ error: "workspace_not_found" }, 404);
    }
    const roles = await workspaceRoles(db, workspaceId, current.user.id);
    if (roles.length === 0)
      return c.json({ error: "workspace_not_found" }, 404);
    if (!roles.some((role) => allowed.includes(role))) {
      return c.json({ error: "forbidden" }, 403);
    }

    c.set("session", current);
    c.set("workspace", { id: workspaceId, roles });
    await next();
  });

function isWorkspaceRole(role: string): role is WorkspaceRole {
  return role === "owner" || role === "admin" || role === "member";
}
