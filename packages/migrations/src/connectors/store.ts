import {
  type Database,
  type Executor,
  type MigrationConnector,
  member,
  migrationConnectors,
  stripeConnections,
} from "@dop/db";
import { type JobQueue, jobs, transactionDb } from "@dop/queue";
import { and, eq } from "drizzle-orm";
import { MigrationConflict } from "../records.ts";
import { MigrationNotFound } from "../upload-store.ts";
export type ConnectorDeps = { db: Database; boss: JobQueue };
export type ConnectorScope = {
  workspaceId: string;
  userId: string;
  id: string;
};
function selectConnector(
  db: Executor,
  scope: { workspaceId: string; id: string },
) {
  return db
    .select()
    .from(migrationConnectors)
    .where(
      and(
        eq(migrationConnectors.workspaceId, scope.workspaceId),
        eq(migrationConnectors.id, scope.id),
      ),
    );
}
function found(item: MigrationConnector | undefined) {
  if (!item)
    throw new MigrationNotFound(
      "Source connection not found in this workspace.",
    );
  return item;
}
/** The connector, locked until the transaction ends: for changing it. */
export async function findConnector(
  db: Executor,
  scope: { workspaceId: string; id: string },
) {
  const [item] = await selectConnector(db, scope).for("update");
  return found(item);
}
/**
 * The connector as it stands, for showing it. It takes no lock, so it never
 * waits for an import step that holds one while it saves.
 */
export async function readConnector(
  db: Executor,
  scope: { workspaceId: string; id: string },
) {
  const [item] = await selectConnector(db, scope);
  return found(item);
}
export function connectorWhere(
  item: Pick<MigrationConnector, "id" | "workspaceId">,
) {
  return and(
    eq(migrationConnectors.id, item.id),
    eq(migrationConnectors.workspaceId, item.workspaceId),
  );
}
export async function checkAuthority(tx: Executor, item: MigrationConnector) {
  const [membership] = await tx
    .select({ role: member.role })
    .from(member)
    .where(
      and(
        eq(member.organizationId, item.workspaceId),
        eq(member.userId, item.approvedByUserId ?? item.requestedByUserId),
      ),
    );
  if (
    !membership?.role
      .split(",")
      .some((role) => ["owner", "admin"].includes(role))
  )
    throw new MigrationConflict(
      "A workspace owner or admin must resume this migration.",
    );
  const [connection] = await tx
    .select()
    .from(stripeConnections)
    .where(
      and(
        eq(stripeConnections.id, item.stripeConnectionId),
        eq(stripeConnections.workspaceId, item.workspaceId),
        eq(stripeConnections.livemode, item.livemode),
        eq(stripeConnections.stripeAccountId, item.stripeAccountId ?? ""),
        eq(stripeConnections.status, "active"),
      ),
    );
  if (!connection)
    throw new MigrationConflict(
      "Reconnect the same Stripe account before continuing this migration.",
    );
  return connection;
}
/**
 * Queues the connector's next step. Steps that read the source wait a
 * second, pacing its API; the rest are due at once, so the worker runs them
 * one after another in the same invocation instead of waiting to be woken.
 * Moving on clears a passing source error (a deferred request), unless the
 * patch sets one.
 */
export async function enqueueConnector(
  deps: { tx: Executor; boss: JobQueue },
  item: MigrationConnector,
  patch: Partial<MigrationConnector> = {},
  delaySeconds = (patch.phase ?? item.phase) === "discover" ? 1 : 0,
) {
  const step = item.step + 1;
  const queueJobId = await deps.boss.send(
    jobs.migrationConnector.name,
    { connectorId: item.id, step },
    { db: transactionDb(deps.tx), startAfter: delaySeconds },
  );
  if (!queueJobId) throw new Error("Could not queue source migration");
  await deps.tx
    .update(migrationConnectors)
    .set({ error: null, ...patch, step, queueJobId, updatedAt: new Date() })
    .where(connectorWhere(item));
}
