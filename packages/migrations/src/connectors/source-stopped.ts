import { lockWorkspaceMoney, migrationConnectors } from "@dop/db";
import { and, eq, isNotNull, isNull, notInArray } from "drizzle-orm";
import { MigrationConflict } from "../records.ts";
import { connectorStatus } from "./status.ts";
import {
  type ConnectorDeps,
  type ConnectorScope,
  checkAuthority,
  connectorWhere,
  findConnector,
} from "./store.ts";

export async function confirmConnectorSourceStopped(
  deps: ConnectorDeps,
  scope: ConnectorScope,
) {
  await deps.db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, scope.workspaceId);
    const item = await findConnector(tx, scope);
    await checkAuthority(tx, { ...item, approvedByUserId: scope.userId });
    if (
      !item.cutoverAt ||
      ["discovering", "switching", "ready"].includes(item.status)
    )
      throw new MigrationConflict("Wait for the import to finish first.");
    if (item.sourceStoppedAt) return;
    await tx
      .update(migrationConnectors)
      .set({
        sourceStoppedAt: new Date(),
        sourceStoppedByUserId: scope.userId,
        updatedAt: new Date(),
      })
      .where(
        item.sourceAccount
          ? and(
              eq(migrationConnectors.workspaceId, item.workspaceId),
              eq(migrationConnectors.source, item.source),
              eq(migrationConnectors.sourceAccount, item.sourceAccount),
              eq(migrationConnectors.livemode, item.livemode),
              isNotNull(migrationConnectors.cutoverAt),
              isNull(migrationConnectors.sourceStoppedAt),
              notInArray(migrationConnectors.status, [
                "discovering",
                "switching",
                "ready",
              ]),
            )
          : connectorWhere(item),
      );
  });
  return connectorStatus(deps.db, scope);
}
