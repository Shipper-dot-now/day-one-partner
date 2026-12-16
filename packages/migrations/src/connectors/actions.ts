import {
  lockWorkspaceMoney,
  migrationConnectorRecords,
  migrationConnectors,
  programs,
  stripeConnections,
} from "@dop/db";
import { and, eq } from "drizzle-orm";
import type { z } from "zod";
import { MigrationConflict } from "../records.ts";
import type { ConnectorCreate, ConnectorProgramMapping } from "./contracts.ts";
import { destinationFingerprint } from "./destination.ts";
import { finishedSwitch, mapHeldProgram } from "./held-program.ts";
import { requireSupportedPrograms } from "./program-support.ts";
import { reReadAtSwitch } from "./record-counts.ts";
import { sourceAdapter } from "./registry.ts";
import { connectorStatus } from "./status.ts";
import {
  type ConnectorDeps,
  type ConnectorScope,
  checkAuthority,
  connectorWhere,
  enqueueConnector,
  findConnector,
} from "./store.ts";

export async function createConnector(
  deps: ConnectorDeps & {
    encrypt: (value: string) => string;
    livemode: boolean;
  },
  scope: { workspaceId: string; userId: string },
  input: z.infer<typeof ConnectorCreate>,
) {
  await deps.db.transaction(async (tx) => {
    const [connection] = await tx
      .select()
      .from(stripeConnections)
      .where(
        and(
          eq(stripeConnections.workspaceId, scope.workspaceId),
          eq(stripeConnections.livemode, deps.livemode),
          eq(stripeConnections.status, "active"),
        ),
      );
    if (!connection)
      throw new MigrationConflict(
        "Connect Stripe before importing. Its test or live mode determines where records belong.",
      );
    const [created] = await tx
      .insert(migrationConnectors)
      .values({
        id: input.id,
        workspaceId: scope.workspaceId,
        requestedByUserId: scope.userId,
        source: input.source,
        sourceAccount:
          input.source === "firstpromoter" ? (input.accountId ?? null) : null,
        stripeConnectionId: connection.id,
        stripeAccountId: connection.stripeAccountId,
        livemode: connection.livemode,
        encryptedCredentials: deps.encrypt(
          JSON.stringify({ apiKey: input.apiKey, accountId: input.accountId }),
        ),
        tasks: sourceAdapter(input.source).initialTasks,
      })
      .onConflictDoNothing()
      .returning();
    if (!created)
      throw new MigrationConflict(
        "This connection ID already exists. Check its progress instead of submitting credentials again.",
      );
    await enqueueConnector({ tx, boss: deps.boss }, created);
  });
  return connectorStatus(deps.db, {
    workspaceId: scope.workspaceId,
    id: input.id,
  });
}
export async function switchConnector(
  deps: ConnectorDeps,
  scope: ConnectorScope,
  input: { fingerprint: string; commissionEmails: boolean },
) {
  const expected = input.fingerprint;
  await deps.db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, scope.workspaceId);
    const [item] = await tx
      .select()
      .from(migrationConnectors)
      .where(
        and(
          eq(migrationConnectors.id, scope.id),
          eq(migrationConnectors.workspaceId, scope.workspaceId),
        ),
      )
      .for("update");
    if (!item) throw new MigrationConflict("Source connection not found.");
    if (item.status === "switching" || item.status === "completed") return;
    if (item.status !== "ready" || item.fingerprint !== expected)
      throw new MigrationConflict(
        "Review this connection's current summary before switching.",
      );
    await checkAuthority(tx, { ...item, approvedByUserId: scope.userId });
    // Every list is read again, so nothing that changed since the summary
    // is missed; a record no longer listed is dropped. What the per-record
    // lookups found (each affiliate's links and payout details) isn't looked
    // up again, so it's kept from the first read.
    await tx
      .update(migrationConnectorRecords)
      .set({ seen: false })
      .where(
        and(eq(migrationConnectorRecords.connectorId, item.id), reReadAtSwitch),
      );
    await enqueueConnector({ tx, boss: deps.boss }, item, {
      status: "switching",
      phase: "discover",
      // Applying a refresh (refresh.ts) keeps the cutover the switch set.
      cutoverAt: item.cutoverAt ?? new Date(),
      // Applying a read after the old tool's payouts were confirmed off
      // keeps that confirmation: it brought in no balances.
      ...(item.cutoverAt
        ? {}
        : { sourceStoppedAt: null, sourceStoppedByUserId: null }),
      approvedByUserId: scope.userId,
      approvedFingerprint: expected,
      // Applying a refresh keeps the choice made at the switch.
      commissionEmails: item.cutoverAt
        ? item.commissionEmails
        : input.commissionEmails,
      tasks: sourceAdapter(item.source).initialTasks,
      cursor: null,
      error: null,
    });
  });
  return connectorStatus(deps.db, scope);
}
export async function mapConnectorProgram(
  deps: ConnectorDeps,
  scope: ConnectorScope,
  input: z.infer<typeof ConnectorProgramMapping>,
) {
  await deps.db.transaction(async (tx) => {
    const item = await findConnector(tx, scope);
    if (finishedSwitch(item)) {
      await mapHeldProgram(
        { tx, boss: deps.boss },
        { item, userId: scope.userId, mapping: input },
      );
      return;
    }
    if (item.status !== "ready")
      throw new MigrationConflict(
        "Wait for source discovery to finish before confirming terms.",
      );
    await requireSupportedPrograms(tx, item, input.sourceProgramId);
    const [program] = await tx
      .select()
      .from(programs)
      .where(
        and(
          eq(programs.id, input.destinationProgramId),
          eq(programs.workspaceId, scope.workspaceId),
        ),
      );
    if (!program)
      throw new MigrationConflict(
        "Destination program not found in this workspace.",
      );
    const updated = await tx
      .update(migrationConnectorRecords)
      .set({
        destinationId: program.id,
        destinationFingerprint: destinationFingerprint(program),
        issues: [],
      })
      .where(
        and(
          eq(migrationConnectorRecords.connectorId, item.id),
          eq(migrationConnectorRecords.workspaceId, scope.workspaceId),
          eq(migrationConnectorRecords.kind, "program"),
          eq(migrationConnectorRecords.externalId, input.sourceProgramId),
        ),
      )
      .returning({ id: migrationConnectorRecords.id });
    if (!updated.length)
      throw new MigrationConflict("Source program not found.");
    await enqueueConnector({ tx, boss: deps.boss }, item, {
      status: "discovering",
      phase: "prepare",
      cursor: null,
      fingerprint: null,
    });
  });
  return connectorStatus(deps.db, scope);
}
export async function retryConnector(
  deps: ConnectorDeps,
  scope: ConnectorScope,
) {
  await deps.db.transaction(async (tx) => {
    const item = await findConnector(tx, scope);
    if (!["failed", "attention"].includes(item.status)) return;
    if (!item.encryptedCredentials && item.phase === "discover")
      throw new MigrationConflict("Connect again with a valid source key.");
    await checkAuthority(tx, {
      ...item,
      approvedByUserId: item.cutoverAt ? scope.userId : null,
      requestedByUserId: scope.userId,
    });
    await enqueueConnector({ tx, boss: deps.boss }, item, {
      ...(item.status === "attention"
        ? { phase: "activate" as const, cursor: null }
        : {}),
      status: item.cutoverAt ? "switching" : "discovering",
      error: null,
      dismissedAt: null,
      approvedByUserId: item.cutoverAt ? scope.userId : null,
    });
  });
  return connectorStatus(deps.db, scope);
}
export async function dismissConnector(
  deps: ConnectorDeps,
  scope: ConnectorScope,
  dismissed: boolean,
) {
  const item = await findConnector(deps.db, scope);
  if (["discovering", "switching"].includes(item.status))
    throw new MigrationConflict(
      "Wait for processing to stop before hiding this import.",
    );
  await deps.db
    .update(migrationConnectors)
    .set({ dismissedAt: dismissed ? new Date() : null })
    .where(connectorWhere(item));
  return connectorStatus(deps.db, scope);
}
export async function confirmConnectorTerms(
  deps: ConnectorDeps,
  scope: ConnectorScope,
  input: { sourceProgramId: string; attribution: "first_click" | "last_click" },
) {
  await deps.db.transaction(async (tx) => {
    const item = await findConnector(tx, scope);
    if (item.status !== "ready")
      throw new MigrationConflict(
        "Wait for discovery before confirming program settings.",
      );
    const [row] = await tx
      .select()
      .from(migrationConnectorRecords)
      .where(
        and(
          eq(migrationConnectorRecords.connectorId, item.id),
          eq(migrationConnectorRecords.kind, "program"),
          eq(migrationConnectorRecords.externalId, input.sourceProgramId),
        ),
      );
    if (row?.data.kind !== "program" || !row.data.rule)
      throw new MigrationConflict(
        "These source terms need a matching destination program.",
      );
    const data = {
      ...row.data,
      rule: { ...row.data.rule, attribution: input.attribution },
      issues: row.data.issues.filter(
        (issue) => !issue.startsWith("Rewardful does not expose"),
      ),
    };
    await tx
      .update(migrationConnectorRecords)
      .set({
        data,
        issues: data.issues,
        confirmedAttribution: input.attribution,
      })
      .where(eq(migrationConnectorRecords.id, row.id));
    await enqueueConnector({ tx, boss: deps.boss }, item, {
      phase: "prepare",
      status: "discovering",
      cursor: null,
      fingerprint: null,
    });
  });
  return connectorStatus(deps.db, scope);
}
