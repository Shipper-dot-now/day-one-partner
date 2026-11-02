import { migrationConnectors } from "@dop/db";
import { MigrationConflict } from "../records.ts";
import {
  type ConnectorDeps,
  type ConnectorScope,
  connectorWhere,
  findConnector,
} from "./store.ts";

/**
 * Deletes an import and everything it read, as if the source had never
 * been connected; its records go with it. Only before the switch: after
 * it, affiliates and balances exist, so it can only be dismissed. A step
 * still in flight finds the import gone and saves nothing.
 */
export async function deleteConnector(
  deps: Pick<ConnectorDeps, "db">,
  scope: Omit<ConnectorScope, "userId">,
) {
  await deps.db.transaction(async (tx) => {
    const item = await findConnector(tx, scope);
    if (item.cutoverAt)
      throw new MigrationConflict(
        "This import has already moved affiliates and balances, so it can't be deleted. Dismiss hides it instead.",
      );
    await tx.delete(migrationConnectors).where(connectorWhere(item));
  });
}
