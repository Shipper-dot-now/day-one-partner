import { eq } from "drizzle-orm";
import type { Executor } from "./client.ts";
import { member, user } from "./schema/auth.ts";

/**
 * The people who run a workspace (owners and admins), who get its
 * notifications. Better Auth stores several roles as a comma-separated list.
 */
export async function workspaceAdmins(
  db: Executor,
  workspaceId: string,
): Promise<{ name: string; email: string }[]> {
  const rows = await db
    .select({ name: user.name, email: user.email, role: member.role })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(eq(member.organizationId, workspaceId))
    .orderBy(user.email);
  return rows
    .filter(({ role }) =>
      role.split(",").some((r) => r === "owner" || r === "admin"),
    )
    .map(({ name, email }) => ({ name, email }));
}
