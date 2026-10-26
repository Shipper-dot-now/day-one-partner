import { eq, sql } from "drizzle-orm";
import type { Executor } from "./client.ts";
import { moneyLocks } from "./schema/money-locks.ts";

/**
 * Applies one workspace's money changes one at a time, until the
 * transaction ends. The worker handles several events at once, and events
 * about the same customer or payment (a checkout and its invoice, a refund
 * and the payment it refunds) can arrive together; serialized, each sees
 * the other's writes, so nothing waits for the daily check. Different
 * workspaces still run in parallel. Taking it twice in one transaction is
 * harmless.
 *
 * Locks the workspace's money_locks row, creating it the first time. Two
 * transactions creating it at once still queue: the second insert waits
 * for the first to commit, then finds the row and waits for its lock.
 */
export async function lockWorkspaceMoney(
  db: Executor,
  workspaceId: string,
): Promise<void> {
  await db.insert(moneyLocks).values({ workspaceId }).onConflictDoNothing();
  await db
    .select({ found: sql`1` })
    .from(moneyLocks)
    .where(eq(moneyLocks.workspaceId, workspaceId))
    .for("update");
}
