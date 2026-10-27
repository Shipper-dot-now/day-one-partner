import {
  type Executor,
  type MigrationConnector,
  migrationConnectorRecords,
  type SourceProgram,
} from "@dop/db";
import { and, eq } from "drizzle-orm";
import { MigrationConflict } from "../records.ts";

export function requireSupportedProgram(program: SourceProgram) {
  if (program.blockingReasons?.length)
    throw new MigrationConflict(
      `This campaign cannot preserve its source reward terms: ${program.blockingReasons.join(" ")}`,
    );
}

export async function requireSupportedPrograms(
  tx: Executor,
  item: MigrationConnector,
  sourceProgramId?: string,
) {
  const rows = await tx
    .select({ data: migrationConnectorRecords.data })
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.workspaceId, item.workspaceId),
        eq(migrationConnectorRecords.connectorId, item.id),
        eq(migrationConnectorRecords.kind, "program"),
        sourceProgramId
          ? eq(migrationConnectorRecords.externalId, sourceProgramId)
          : undefined,
      ),
    );
  for (const row of rows)
    if (row.data.kind === "program") requireSupportedProgram(row.data);
}
