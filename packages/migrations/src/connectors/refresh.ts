import { lockWorkspaceMoney, migrationConnectorRecords } from "@dop/db";
import { and, eq, sql } from "drizzle-orm";
import { MigrationConflict } from "../records.ts";
import { reReadAtSwitch } from "./record-counts.ts";
import { sourceAdapter } from "./registry.ts";
import { connectorStatus } from "./status.ts";
import {
  type ConnectorDeps,
  type ConnectorScope,
  checkAuthority,
  enqueueConnector,
  findConnector,
} from "./store.ts";

/**
 * Reads the source again for an import that has already switched, so what
 * changed there since, and what today's rules read differently, comes
 * across. It keeps the cutover the switch set: balances stay "as of" that
 * moment, so nothing earned here since is counted a second time.
 *
 * The key is asked for again, since it was deleted when the import
 * finished. The account is read into a fresh summary and stops at "ready",
 * for the company to review the totals and apply them (the switch action).
 * Affiliates and customers already in are left as they are; ones new at
 * the source come in; and affiliates whose balance was held back for
 * reconciliation are tried again. A balance already imported isn't touched
 * here: "Update balances" changes those.
 *
 * A read that stops (the key was rejected, say) leaves the import as it
 * was, to be read again with the right key.
 *
 * Once the old tool's payouts are confirmed off, what it says is owed no
 * longer decides anything here: a read then brings in only affiliates,
 * their codes and customers new there. Held balances aren't tried again
 * and no balance is imported (balances.ts), and payouts stay confirmed off.
 */
export async function refreshConnector(
  deps: ConnectorDeps & { encrypt: (value: string) => string },
  scope: ConnectorScope,
  input: { apiKey: string; accountId?: string | undefined },
) {
  await deps.db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, scope.workspaceId);
    const item = await findConnector(tx, scope);
    // Finished once, and not reading or moving right now. "failed" and
    // "ready" are an earlier read that stopped (a rejected key, say) or
    // whose summary is waiting: both can be read again with a fresh key.
    if (
      !item.cutoverAt ||
      !item.notifiedAt ||
      !["completed", "attention", "failed", "ready"].includes(item.status)
    )
      throw new MigrationConflict(
        "Only an import that has finished its switch can be read again.",
      );
    if (
      item.source === "firstpromoter" &&
      input.accountId !== item.sourceAccount
    )
      throw new MigrationConflict(
        "This Account ID is for a different FirstPromoter account than the one imported.",
      );
    await checkAuthority(tx, {
      ...item,
      approvedByUserId: null,
      requestedByUserId: scope.userId,
    });
    const records = migrationConnectorRecords;
    const mine = and(
      eq(records.connectorId, item.id),
      eq(records.workspaceId, item.workspaceId),
    );
    await tx
      .update(records)
      .set({ seen: false })
      .where(and(mine, reReadAtSwitch));
    // A balance held back for reconciliation left its commissions marked
    // done, with the reason on them. Under today's reading they may add up,
    // unless the old tool's payouts are off: then no balance comes across.
    if (!item.sourceStoppedAt)
      await tx
        .update(records)
        .set({ processed: false })
        .where(
          and(
            mine,
            eq(records.kind, "commission"),
            eq(records.processed, true),
            sql`cardinality(${records.issues}) > 0`,
          ),
        );
    await enqueueConnector({ tx, boss: deps.boss }, item, {
      status: "discovering",
      phase: "discover",
      requestedByUserId: scope.userId,
      approvedByUserId: null,
      approvedFingerprint: null,
      encryptedCredentials: deps.encrypt(
        JSON.stringify({ apiKey: input.apiKey, accountId: input.accountId }),
      ),
      tasks: sourceAdapter(item.source).initialTasks,
      cursor: null,
      fingerprint: null,
      error: null,
      dismissedAt: null,
    });
  });
  return connectorStatus(deps.db, scope);
}
