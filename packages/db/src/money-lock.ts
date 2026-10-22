import { sql } from "drizzle-orm";
import type { Executor } from "./client.ts";

/**
 * Applies one workspace's money changes one at a time, until the
 * transaction ends. The worker handles several events at once, and events
 * about the same customer or payment (a checkout and its invoice, a refund
 * and the payment it refunds) can arrive together; serialized, each sees
 * the other's writes, so nothing waits for the daily check. Different
 * workspaces still run in parallel. Taking it twice in one transaction is
 * harmless.
 */
export async function lockWorkspaceMoney(
  db: Executor,
  workspaceId: string,
): Promise<void> {
  await db.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`money:${workspaceId}`}, 0))`,
  );
}
