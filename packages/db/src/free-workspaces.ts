import { eq } from "drizzle-orm";
import type { Executor } from "./client.ts";
import { freeWorkspaces } from "./schema/billing.ts";

/** Whether our staff exempted the workspace from billing. */
export async function isFreeWorkspace(
  db: Executor,
  workspaceId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ workspaceId: freeWorkspaces.workspaceId })
    .from(freeWorkspaces)
    .where(eq(freeWorkspaces.workspaceId, workspaceId));
  return row !== undefined;
}

/** Every workspace exempted from billing, for jobs that go through them all. */
export async function freeWorkspaceIds(db: Executor): Promise<Set<string>> {
  const rows = await db
    .select({ workspaceId: freeWorkspaces.workspaceId })
    .from(freeWorkspaces);
  return new Set(rows.map(({ workspaceId }) => workspaceId));
}

/** Exempts a workspace from billing, or ends its exemption. Safe to repeat. */
export async function setFreeWorkspace(
  db: Executor,
  input: { workspaceId: string; free: boolean; staffUserId: string },
): Promise<void> {
  if (!input.free) {
    await db
      .delete(freeWorkspaces)
      .where(eq(freeWorkspaces.workspaceId, input.workspaceId));
    return;
  }
  await db
    .insert(freeWorkspaces)
    .values({ workspaceId: input.workspaceId, createdBy: input.staffUserId })
    .onConflictDoNothing();
}
