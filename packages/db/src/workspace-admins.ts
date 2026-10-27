import { eq } from "drizzle-orm";
import type { Executor } from "./client.ts";
import { member, user } from "./schema/auth.ts";

/**
 * The people who run a workspace (owners and admins), who get its
 * notifications. Better Auth stores several roles as a comma-separated list.
 * Pass `["owner"]` for its owners alone, who handle billing.
 */
export async function workspaceAdmins(
  db: Executor,
  workspaceId: string,
  roles: readonly string[] = ["owner", "admin"],
): Promise<{ name: string; email: string }[]> {
  const rows = await db
    .select({ name: user.name, email: user.email, role: member.role })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(eq(member.organizationId, workspaceId))
    .orderBy(user.email);
  return rows
    .filter(({ role }) => role.split(",").some((r) => roles.includes(r)))
    .map(({ name, email }) => ({ name, email }));
}
