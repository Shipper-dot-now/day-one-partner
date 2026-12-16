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
/** Why a record of a campaign with no program can't be imported yet. */
export const NO_PROGRAM =
  "Source program and cutover must be confirmed before importing.";

export function membershipId(programId: string, promoterId: string) {
  return `${programId}:${promoterId}`;
}
/**
 * What importing into a source program's destination needs. Its reward
 * terms must still be the ones confirmed, unless `checkTerms` is off: an
 * update of the opening balances after the switch doesn't depend on them.
 */
export async function importContext(
  tx: Executor,
  item: MigrationConnector,
  programKey: string,
  options: { checkTerms: boolean } = { checkTerms: true },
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
    throw new MigrationConflict(NO_PROGRAM);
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
    (options.checkTerms &&
      destinationFingerprint(destination) !== program.fingerprint)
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
