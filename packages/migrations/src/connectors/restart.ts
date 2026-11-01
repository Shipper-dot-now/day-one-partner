import { migrationConnectorRecords } from "@dop/db";
import { and, eq } from "drizzle-orm";
import { MigrationConflict } from "../records.ts";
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
 * Starts an import over: forgets what was read and confirmed so far and
 * reads the source account again from the beginning. Only before the
 * switch, when nothing has been imported; after it, Retry continues. A
 * step still in flight finds its step number changed and saves nothing.
 */
export async function restartConnector(
  deps: ConnectorDeps,
  scope: ConnectorScope,
) {
  await deps.db.transaction(async (tx) => {
    const item = await findConnector(tx, scope);
    if (item.cutoverAt)
      throw new MigrationConflict(
        "This import has already moved affiliates and balances, so it can't start over. Retry continues it instead.",
      );
    if (!item.encryptedCredentials)
      throw new MigrationConflict("Connect again with a valid source key.");
    await checkAuthority(tx, {
      ...item,
      approvedByUserId: null,
      requestedByUserId: scope.userId,
    });
    await tx
      .delete(migrationConnectorRecords)
      .where(
        and(
          eq(migrationConnectorRecords.connectorId, item.id),
          eq(migrationConnectorRecords.workspaceId, item.workspaceId),
        ),
      );
    await enqueueConnector({ tx, boss: deps.boss }, item, {
      status: "discovering",
      phase: "discover",
      tasks: sourceAdapter(item.source).initialTasks,
      cursor: null,
      fingerprint: null,
      error: null,
      dismissedAt: null,
    });
  });
  return connectorStatus(deps.db, scope);
}
