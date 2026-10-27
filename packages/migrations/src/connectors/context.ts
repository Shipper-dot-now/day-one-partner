import {
  type Executor,
  type MigrationConnector,
  migrationConnectorRecords,
  programs,
} from "@dop/db";
import { and, eq } from "drizzle-orm";
import type { ImportContext } from "../records.ts";
import { MigrationConflict } from "../records.ts";
import { destinationFingerprint } from "./destination.ts";
export function membershipId(programId: string, promoterId: string) {
  return `${programId}:${promoterId}`;
}
export async function importContext(
  tx: Executor,
  item: MigrationConnector,
  programKey: string,
): Promise<ImportContext> {
  const [program] = await tx
    .select({
      id: migrationConnectorRecords.destinationId,
      fingerprint: migrationConnectorRecords.destinationFingerprint,
    })
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, item.id),
        eq(migrationConnectorRecords.workspaceId, item.workspaceId),
        eq(migrationConnectorRecords.kind, "program"),
        eq(migrationConnectorRecords.externalId, programKey),
      ),
    );
  if (!program?.id || !item.sourceAccount || !item.cutoverAt)
    throw new MigrationConflict(
      "Source program and cutover must be confirmed before importing.",
    );
  const [destination] = await tx
    .select()
    .from(programs)
    .where(
      and(
        eq(programs.id, program.id),
        eq(programs.workspaceId, item.workspaceId),
      ),
    );
  if (
    !destination ||
    destinationFingerprint(destination) !== program.fingerprint
  )
    throw new MigrationConflict(
      "Destination reward terms changed during migration. Review them before continuing.",
    );
  return {
    tx,
    workspaceId: item.workspaceId,
    input: {
      source: item.source,
      sourceAccount: item.sourceAccount,
      programId: program.id,
      livemode: item.livemode,
      cutoverAt: item.cutoverAt.toISOString(),
      promoters: [],
      customers: [],
      balances: [],
    },
  };
}
