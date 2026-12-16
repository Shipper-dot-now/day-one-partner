import {
  type Database,
  type MigrationConnector,
  migrationConnectorRecords,
  migrationConnectors,
} from "@dop/db";
import type { JobQueue } from "@dop/queue";
import { and, asc, count, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { connectorAffiliateStream } from "./affiliate-stream.ts";
import { affiliatesToTell } from "./affiliates-to-tell.ts";
import { ConnectorStatus } from "./contracts.ts";
import { connectorProgress } from "./progress.ts";
import { connectorRecordGroups } from "./record-counts.ts";
import { readConnector } from "./store.ts";
import { connectorReviewCounts } from "./summary-counts.ts";

export async function connectorStatus(
  db: Database,
  scope: { workspaceId: string; id: string },
  boss?: JobQueue,
) {
  const item = await readConnector(db, scope);
  if (boss) await refreshConnectorJob(db, item, boss);
  const where = and(
    eq(migrationConnectorRecords.workspaceId, scope.workspaceId),
    eq(migrationConnectorRecords.connectorId, item.id),
  );
  // Independent reads, sent together: each is a round trip to the database.
  const [groups, programRows, flagged, amounts, reviewCounts, affiliates] =
    await Promise.all([
      connectorRecordGroups(db, where),
      db
        .select()
        .from(migrationConnectorRecords)
        .where(and(where, eq(migrationConnectorRecords.kind, "program")))
        .orderBy(asc(migrationConnectorRecords.externalId)),
      flaggedRecords(db, where),
      connectorAmounts(db, where),
      connectorReviewCounts(db, item),
      connectorAffiliateStream(db, scope),
    ]);
  const total = (kind: string) =>
    groups.find((g) => g.kind === kind)?.total ?? 0;
  const archived =
    groups.find((g) => g.kind === "promoter")?.archivedPromoters ?? 0;
  const progress = await connectorProgress(db, item, total);
  return ConnectorStatus.parse({
    ...item,
    counts: {
      programs: total("program"),
      // Active affiliates, as the source counts them; archived ones apart.
      promoters: total("promoter") - archived,
      archivedPromoters: archived,
      customers: total("customer"),
      commissions: total("commission"),
      imported: groups.reduce((n, g) => n + g.imported, 0),
      importedPromoters:
        groups.find((g) => g.kind === "promoter")?.importedPromoters ?? 0,
      ...reviewCounts,
    },
    totals: amounts,
    recentAffiliates: affiliates,
    progress,
    issueCount: flagged.count,
    issues: flagged.rows.flatMap((r) =>
      r.issues.map((message) => ({
        id: r.id,
        kind: r.kind,
        externalId: r.externalId,
        message,
      })),
    ),
    programs: programRows.flatMap((r) =>
      r.data.kind === "program"
        ? [
            {
              id: r.externalId,
              name: r.data.name,
              destinationProgramId: r.destinationId,
              rule: r.data.rule,
              issues: r.issues,
              blockingReasons: r.data.blockingReasons ?? [],
            },
          ]
        : [],
    ),
    cutoverAt: item.cutoverAt?.toISOString() ?? null,
    sourceStoppedAt: item.sourceStoppedAt?.toISOString() ?? null,
    affiliatesToldAt: item.affiliatesToldAt?.toISOString() ?? null,
    affiliatesToTell: item.cutoverAt ? await affiliatesToTell(db, item) : 0,
    createdAt: item.createdAt.toISOString(),
    dismissedAt: item.dismissedAt?.toISOString() ?? null,
  });
}
export async function listConnectors(
  db: Database,
  workspaceId: string,
  includeDismissed = false,
  boss?: JobQueue,
) {
  const items = await db
    .select({ id: migrationConnectors.id })
    .from(migrationConnectors)
    .where(
      and(
        eq(migrationConnectors.workspaceId, workspaceId),
        includeDismissed ? undefined : isNull(migrationConnectors.dismissedAt),
      ),
    )
    .orderBy(desc(migrationConnectors.createdAt))
    .limit(20);
  const [hidden] = await db
    .select({ id: migrationConnectors.id })
    .from(migrationConnectors)
    .where(
      and(
        eq(migrationConnectors.workspaceId, workspaceId),
        isNotNull(migrationConnectors.dismissedAt),
      ),
    )
    .limit(1);
  return {
    connectors: await Promise.all(
      items.map(({ id }) => connectorStatus(db, { workspaceId, id }, boss)),
    ),
    hasDismissed: Boolean(hidden),
  };
}

/** The first records with notes for the owner, and how many there are. */
async function flaggedRecords(db: Database, where: ReturnType<typeof and>) {
  const flagged = and(
    where,
    sql`cardinality(${migrationConnectorRecords.issues}) > 0`,
  );
  const [rows, [counted]] = await Promise.all([
    db
      .select({
        id: migrationConnectorRecords.id,
        kind: migrationConnectorRecords.kind,
        externalId: migrationConnectorRecords.externalId,
        issues: migrationConnectorRecords.issues,
      })
      .from(migrationConnectorRecords)
      .where(flagged)
      .orderBy(asc(migrationConnectorRecords.id))
      .limit(20),
    db
      .select({ total: count() })
      .from(migrationConnectorRecords)
      .where(flagged),
  ]);
  return { rows, count: counted?.total ?? 0 };
}

async function connectorAmounts(db: Database, where: ReturnType<typeof and>) {
  return await db
    .select({
      currency: sql<string>`${migrationConnectorRecords.data}->>'currency'`,
      amount: sql<string>`coalesce(sum((${migrationConnectorRecords.data}->>'amount')::numeric) filter (where ${migrationConnectorRecords.data}->>'status' = 'payable'), 0)`,
      held: sql<string>`coalesce(sum((${migrationConnectorRecords.data}->>'amount')::numeric) filter (where ${migrationConnectorRecords.data}->>'status' = 'held'), 0)`,
    })
    .from(migrationConnectorRecords)
    .where(
      and(
        where,
        eq(migrationConnectorRecords.kind, "commission"),
        sql`${migrationConnectorRecords.data}->>'currency' is not null and ${migrationConnectorRecords.data}->>'amount' ~ '^[0-9]+$'`,
      ),
    )
    .groupBy(sql`${migrationConnectorRecords.data}->>'currency'`);
}

async function refreshConnectorJob(
  db: Database,
  item: MigrationConnector,
  boss: JobQueue,
) {
  if (!item.queueJobId || !["discovering", "switching"].includes(item.status))
    return;
  const job = await boss.getJobById("migration-connector", item.queueJobId);
  if (!job || !["failed", "cancelled"].includes(job.state)) return;
  item.status = "failed";
  item.error =
    "Background processing stopped. Retry to continue from the last saved page.";
  await db
    .update(migrationConnectors)
    .set({ status: item.status, error: item.error })
    .where(
      and(
        eq(migrationConnectors.id, item.id),
        eq(migrationConnectors.workspaceId, item.workspaceId),
        eq(migrationConnectors.queueJobId, item.queueJobId),
      ),
    );
}
