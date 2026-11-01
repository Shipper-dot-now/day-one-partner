import {
  type Executor,
  type MigrationConnector,
  migrationConnectorRecords,
} from "@dop/db";
import { and, eq, inArray, sql } from "drizzle-orm";

/**
 * Adds an issue to these promoters of a source program, once. A promoter
 * with an issue isn't imported: it stays for the owner to review.
 */
export async function flagPromoters(
  tx: Executor,
  item: MigrationConnector,
  input: { programKey: string; promoterIds: string[]; issue: string },
): Promise<void> {
  if (!input.promoterIds.length) return;
  const { issues, data } = migrationConnectorRecords;
  await tx
    .update(migrationConnectorRecords)
    .set({
      issues: sql`array_append(${issues}, ${input.issue})`,
      data: sql`jsonb_set(${data}, '{issues}', coalesce(${data}->'issues', '[]'::jsonb) || to_jsonb(${input.issue}::text))`,
    })
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, item.id),
        eq(migrationConnectorRecords.kind, "promoter"),
        eq(migrationConnectorRecords.programKey, input.programKey),
        inArray(migrationConnectorRecords.externalId, input.promoterIds),
        sql`not (${input.issue} = any(${issues}))`,
      ),
    );
}
