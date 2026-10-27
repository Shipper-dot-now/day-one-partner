import {
  type Executor,
  type MigrationConnector,
  migrationConnectors,
} from "@dop/db";
import { and, eq, isNotNull, ne, sql } from "drizzle-orm";
import { MigrationConflict } from "../records.ts";

export async function sourceAccountForSnapshot(
  tx: Executor,
  item: MigrationConnector,
  fallback: string,
) {
  if (item.sourceAccount) return item.sourceAccount;
  const accounts = await tx
    .selectDistinct({ account: migrationConnectors.sourceAccount })
    .from(migrationConnectors)
    .where(
      and(
        eq(migrationConnectors.workspaceId, item.workspaceId),
        eq(migrationConnectors.source, item.source),
        ne(migrationConnectors.id, item.id),
        isNotNull(migrationConnectors.sourceAccount),
        sql`exists (
        select 1 from migration_connector_records previous
        join migration_connector_records current on current.external_id = previous.external_id
          and current.kind = 'program' and current.connector_id = ${item.id}
        where previous.connector_id = ${migrationConnectors.id} and previous.kind = 'program'
          and previous.workspace_id = ${item.workspaceId} and current.workspace_id = ${item.workspaceId}
      )`,
      ),
    )
    .limit(2);
  if (accounts.length > 1)
    throw new MigrationConflict(
      "These source programs overlap multiple previous account labels. Reconcile the existing imports before connecting again.",
    );
  return accounts[0]?.account ?? `${item.source}:${fallback}`;
}
