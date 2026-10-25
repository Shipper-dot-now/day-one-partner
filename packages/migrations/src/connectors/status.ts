import {
  type Database,
  type MigrationConnector,
  migrationConnectorRecords,
  migrationConnectors,
} from "@dop/db";
import type { PgBoss } from "@dop/queue";
import { and, asc, count, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { connectorAffiliateStream } from "./affiliate-stream.ts";
import { ConnectorStatus } from "./contracts.ts";
import { findConnector } from "./store.ts";
import { connectorReviewCounts } from "./summary-counts.ts";

export async function connectorStatus(
  db: Database,
  scope: { workspaceId: string; id: string },
  boss?: PgBoss,
) {
  const item = await findConnector(db, scope);
  if (boss) await refreshConnectorJob(db, item, boss);
  const where = and(
    eq(migrationConnectorRecords.workspaceId, scope.workspaceId),
    eq(migrationConnectorRecords.connectorId, item.id),
  );
  const groups = await db
    .select({
      kind: migrationConnectorRecords.kind,
      total: sql<number>`count(distinct case
        when ${migrationConnectorRecords.kind} = 'promoter'
          then ${migrationConnectorRecords.data}->>'id'
        else ${migrationConnectorRecords.id}::text end)`.mapWith(Number),
      imported: count(
        sql`case when ${migrationConnectorRecords.processed} then 1 end`,
      ),
    })
    .from(migrationConnectorRecords)
    .where(where)
    .groupBy(migrationConnectorRecords.kind);
  const programRows = await db
    .select()
    .from(migrationConnectorRecords)
    .where(and(where, eq(migrationConnectorRecords.kind, "program")))
    .orderBy(asc(migrationConnectorRecords.externalId));
  const issues = await db
    .select({
      id: migrationConnectorRecords.id,
      kind: migrationConnectorRecords.kind,
      externalId: migrationConnectorRecords.externalId,
      issues: migrationConnectorRecords.issues,
    })
    .from(migrationConnectorRecords)
    .where(
      and(where, sql`cardinality(${migrationConnectorRecords.issues}) > 0`),
    )
    .orderBy(asc(migrationConnectorRecords.id))
    .limit(20);
  const [issueCount] = await db
    .select({ total: count() })
    .from(migrationConnectorRecords)
    .where(
      and(where, sql`cardinality(${migrationConnectorRecords.issues}) > 0`),
    );
  const amounts = await connectorAmounts(db, where);
  const total = (kind: string) =>
    groups.find((g) => g.kind === kind)?.total ?? 0;
  return ConnectorStatus.parse({
    ...item,
    counts: {
      programs: total("program"),
      promoters: total("promoter"),
      customers: total("customer"),
      commissions: total("commission"),
      imported: groups.reduce((n, g) => n + g.imported, 0),
      ...(await connectorReviewCounts(db, item)),
    },
    totals: amounts,
    recentAffiliates: await connectorAffiliateStream(db, scope),
    issueCount: issueCount?.total ?? 0,
    issues: issues.flatMap((r) =>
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
    createdAt: item.createdAt.toISOString(),
    dismissedAt: item.dismissedAt?.toISOString() ?? null,
  });
}
export async function listConnectors(
  db: Database,
  workspaceId: string,
  includeDismissed = false,
  boss?: PgBoss,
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
  boss: PgBoss,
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
