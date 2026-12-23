import { eq } from "drizzle-orm";
import type { Executor } from "./client.ts";
import { earlierWorkspaces } from "./schema/billing.ts";

/** Whether the workspace keeps the terms from before MRR billing. */
export async function keepsEarlierTerms(
  db: Executor,
  workspaceId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ workspaceId: earlierWorkspaces.workspaceId })
    .from(earlierWorkspaces)
    .where(eq(earlierWorkspaces.workspaceId, workspaceId));
  return row !== undefined;
}
