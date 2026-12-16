import {
  type Executor,
  type MigrationConnector,
  migrationConnectorRecords,
  programs,
} from "@dop/db";
import type { JobQueue } from "@dop/queue";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import { MigrationConflict } from "../records.ts";
import { NO_PROGRAM } from "./context.ts";
import type { ConnectorProgramMapping } from "./contracts.ts";
import { destinationFingerprint } from "./destination.ts";
import { requireSupportedPrograms } from "./program-support.ts";
import { checkAuthority, enqueueConnector } from "./store.ts";

/** Whether the import has switched and finished, and isn't running now. */
export function finishedSwitch(item: MigrationConnector) {
  return (
    Boolean(item.cutoverAt && item.notifiedAt) &&
    ["attention", "completed"].includes(item.status)
  );
}

/**
 * Confirms the matching program for a campaign the switch held back (its
 * terms needed a person), after the switch. Its affiliates and customers
 * were saved at the switch, so they come across from what the import
 * holds, without reading the source again: the old tool may be cancelled
 * by now. The import's steps run again over the saved records; the ones
 * already imported are skipped, and balances already imported aren't
 * touched.
 *
 * Only while the old tool's payouts aren't confirmed off: once they are,
 * nothing it held back decides anything here (as with reading it again).
 */
export async function mapHeldProgram(
  deps: { tx: Executor; boss: JobQueue },
  input: {
    item: MigrationConnector;
    userId: string;
    mapping: z.infer<typeof ConnectorProgramMapping>;
  },
) {
  const { tx, boss } = deps;
  const { item, mapping } = input;
  if (item.sourceStoppedAt)
    throw new MigrationConflict(
      "This source's payouts are confirmed off, so its held campaigns can't be imported any more.",
    );
  await checkAuthority(tx, { ...item, approvedByUserId: input.userId });
  await requireSupportedPrograms(tx, item, mapping.sourceProgramId);
  const records = migrationConnectorRecords;
  const mine = and(
    eq(records.connectorId, item.id),
    eq(records.workspaceId, item.workspaceId),
  );
  const [held] = await tx
    .select({ id: records.id, destinationId: records.destinationId })
    .from(records)
    .where(
      and(
        mine,
        eq(records.kind, "program"),
        eq(records.externalId, mapping.sourceProgramId),
      ),
    );
  if (!held) throw new MigrationConflict("Source program not found.");
  if (held.destinationId)
    throw new MigrationConflict("This campaign is already imported.");
  const [program] = await tx
    .select()
    .from(programs)
    .where(
      and(
        eq(programs.id, mapping.destinationProgramId),
        eq(programs.workspaceId, item.workspaceId),
      ),
    );
  if (!program)
    throw new MigrationConflict(
      "Destination program not found in this workspace.",
    );
  await tx
    .update(records)
    .set({
      destinationId: program.id,
      destinationFingerprint: destinationFingerprint(program),
      issues: [],
    })
    .where(eq(records.id, held.id));
  // Its affiliates and customers failed to import only for want of a
  // program: they go back to the issues the source gave them.
  await tx
    .update(records)
    .set({
      issues: sql`array(select jsonb_array_elements_text(coalesce(${records.data}->'issues', '[]'::jsonb)))`,
    })
    .where(
      and(
        mine,
        eq(records.programKey, mapping.sourceProgramId),
        inArray(records.kind, ["promoter", "customer"]),
        eq(records.processed, false),
      ),
    );
  // Its unpaid commissions were set aside at the switch for the same
  // reason. They are tried again, as reading the source again would: the
  // balance comes across as of the cutover, as everyone else's did.
  await tx
    .update(records)
    .set({ processed: false, issues: [] })
    .where(
      and(
        mine,
        eq(records.programKey, mapping.sourceProgramId),
        eq(records.kind, "commission"),
        eq(records.processed, true),
        sql`${NO_PROGRAM} = any(${records.issues})`,
      ),
    );
  await enqueueConnector({ tx, boss }, item, {
    status: "switching",
    phase: "programs",
    cursor: null,
    error: null,
    dismissedAt: null,
    requestedByUserId: input.userId,
    approvedByUserId: input.userId,
  });
}
