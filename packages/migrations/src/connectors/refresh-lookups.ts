import {
  type Executor,
  type MigrationConnector,
  migrationConnectorRecords as records,
} from "@dop/db";
import { and, eq, inArray } from "drizzle-orm";
import type { SourceTask } from "./types.ts";

/**
 * At the switch, the lookups a list leads to (each affiliate's links and
 * payout details, a Tolt customer's link) are made again only for what the
 * summary's read didn't know: an affiliate or link new since then. Called
 * before the page is saved, so a record already stored was known before.
 */
export async function lookupsStillNeeded(
  tx: Executor,
  item: MigrationConnector,
  tasks: SourceTask[],
) {
  const parents = [
    ...new Set(tasks.flatMap((task) => (task.parentId ? [task.parentId] : []))),
  ];
  if (!item.cutoverAt || !parents.length) return tasks;
  const known = await tx
    .select({ id: records.externalId })
    .from(records)
    .where(
      and(
        eq(records.connectorId, item.id),
        inArray(records.kind, ["promoter", "link"]),
        inArray(records.externalId, parents),
      ),
    );
  const knownIds = new Set(known.map((row) => row.id));
  return tasks.filter((task) => !task.parentId || !knownIds.has(task.parentId));
}
