import {
  type Executor,
  type MigrationConnector,
  migrationRecords,
  type Program,
  programs,
} from "@dop/db";
import { and, eq, sql } from "drizzle-orm";

/**
 * An import that has finished its switch. From then on each source program
 * belongs to the program it was imported into, whatever the source says
 * later: reading it again never undoes that.
 */
export const hasSwitched = (item: MigrationConnector) =>
  Boolean(item.cutoverAt && item.notifiedAt);

/**
 * The program a source program was imported into, from the permanent
 * record the import wrote at the time; null if it never was.
 */
export async function importedProgram(
  tx: Executor,
  item: MigrationConnector,
  externalId: string,
): Promise<Program | null> {
  if (!item.sourceAccount) return null;
  const [found] = await tx
    .select({ program: programs })
    .from(migrationRecords)
    .innerJoin(
      programs,
      and(
        // A record's target is text: other kinds point at other tables.
        sql`${programs.id}::text = ${migrationRecords.targetId}`,
        eq(programs.workspaceId, migrationRecords.workspaceId),
      ),
    )
    .where(
      and(
        eq(migrationRecords.workspaceId, item.workspaceId),
        eq(migrationRecords.source, item.source),
        eq(migrationRecords.sourceAccount, item.sourceAccount),
        eq(migrationRecords.livemode, item.livemode),
        eq(migrationRecords.kind, "program"),
        eq(migrationRecords.externalId, externalId),
      ),
    );
  return found?.program ?? null;
}
