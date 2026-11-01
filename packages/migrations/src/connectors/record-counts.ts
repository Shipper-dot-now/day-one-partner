import { type Database, migrationConnectorRecords } from "@dop/db";
import { type and, count, sql } from "drizzle-orm";

/** What one counted record is: an affiliate in several programs is one. */
export const countedRecord = sql`case
  when ${migrationConnectorRecords.kind} = 'promoter'
    then ${migrationConnectorRecords.data}->>'id'
  else ${migrationConnectorRecords.id}::text end`;

export function connectorRecordGroups(
  db: Database,
  where: ReturnType<typeof and>,
) {
  return db
    .select({
      kind: migrationConnectorRecords.kind,
      total: sql<number>`count(distinct ${countedRecord})`.mapWith(Number),
      imported: count(
        sql`case when ${migrationConnectorRecords.processed} then 1 end`,
      ),
      importedPromoters:
        sql<number>`count(distinct case when ${migrationConnectorRecords.processed} and ${migrationConnectorRecords.kind} = 'promoter' then ${migrationConnectorRecords.data}->>'id' end)`.mapWith(
          Number,
        ),
    })
    .from(migrationConnectorRecords)
    .where(where)
    .groupBy(migrationConnectorRecords.kind);
}
