import {
  type Database,
  importedCustomers,
  type MigrationConnector,
  migrationConnectorRecords,
  migrationConnectors,
  workspaceAdmins,
} from "@dop/db";
import { enqueueEmail, type JobQueue, transactionDb } from "@dop/queue";
import { and, count, eq, sql } from "drizzle-orm";
import {
  checkAuthority,
  connectorWhere,
  enqueueConnector,
  findConnector,
} from "./store.ts";
export async function finishConnector(
  deps: { db: Database; boss: JobQueue; webUrl: string },
  item: MigrationConnector,
) {
  await deps.db.transaction(async (tx) => {
    const current = await findConnector(tx, item);
    if (current.step !== item.step) return;
    await checkAuthority(tx, current);
    const scope = and(
      eq(migrationConnectorRecords.connectorId, item.id),
      eq(migrationConnectorRecords.workspaceId, item.workspaceId),
    );
    const [pending] = await tx
      .select({ id: importedCustomers.id })
      .from(importedCustomers)
      .innerJoin(
        migrationConnectorRecords,
        and(
          eq(migrationConnectorRecords.destinationId, importedCustomers.id),
          eq(
            migrationConnectorRecords.workspaceId,
            importedCustomers.workspaceId,
          ),
        ),
      )
      .where(and(scope, eq(importedCustomers.activationStatus, "queued")))
      .limit(1);
    if (pending) {
      await enqueueConnector({ tx, boss: deps.boss }, current, {}, 10);
      return;
    }
    await tx
      .update(migrationConnectorRecords)
      .set({
        issues: [
          "Customer activation failed. Open Customer review to inspect and retry the billing catch-up.",
        ],
      })
      .where(
        and(
          scope,
          eq(migrationConnectorRecords.kind, "customer"),
          sql`${migrationConnectorRecords.destinationId} in (select id from imported_customers where workspace_id = ${item.workspaceId} and activation_status = 'failed')`,
        ),
      );
    const [issues] = await tx
      .select({ total: count() })
      .from(migrationConnectorRecords)
      .where(
        and(scope, sql`cardinality(${migrationConnectorRecords.issues}) > 0`),
      );
    const status = issues?.total ? "attention" : "completed";
    if (!current.notifiedAt)
      for (const admin of await workspaceAdmins(tx, item.workspaceId)) {
        await enqueueEmail(
          deps.boss,
          {
            to: admin.email,
            expiresAt: new Date(Date.now() + 48 * 3600_000).toISOString(),
            template: {
              kind: "migration-finished",
              source: item.source,
              needsReview: status === "attention",
              actionUrl: `${deps.webUrl}/workspaces/${encodeURIComponent(item.workspaceId)}/migrations`,
            },
          },
          { db: transactionDb(tx) },
        );
      }
    await tx
      .update(migrationConnectors)
      .set({
        status,
        encryptedCredentials: null,
        notifiedAt: current.notifiedAt ?? new Date(),
        error: null,
        updatedAt: new Date(),
      })
      .where(connectorWhere(item));
  });
}
