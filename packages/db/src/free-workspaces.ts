import { eq } from "drizzle-orm";
import type { Executor } from "./client.ts";
import { freeWorkspaces } from "./schema/billing.ts";

/** Whether the workspace is exempt from billing (free_workspaces). */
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
