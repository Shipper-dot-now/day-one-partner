import {
  type Database,
  lockWorkspaceMoney,
  type MigrationConnector,
  migrationConnectorRecords,
} from "@dop/db";
import type { JobQueue } from "@dop/queue";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { MigrationConflict } from "../records.ts";
import { readDiscoveryPages } from "./discovery-pages.ts";
import { lookupsStillNeeded } from "./refresh-lookups.ts";
import { sourceAccountForSnapshot } from "./source-account.ts";
import { stageSourceRecords } from "./stage.ts";
import { checkAuthority, enqueueConnector, findConnector } from "./store.ts";
import { sourceRequest } from "./transport.ts";
import type { SourceCredentials } from "./types.ts";

export async function discoverPage(
  deps: {
    db: Database;
    boss: JobQueue;
    decrypt: (value: string) => string;
    fetch?: typeof fetch;
  },
  item: MigrationConnector,
  signal: AbortSignal,
) {
  const task = item.tasks[0];
  if (!task) return finishDiscovery(deps, item);
  if (!item.encryptedCredentials)
    throw new MigrationConflict(
      "Source credentials are unavailable. Connect again.",
    );
  const credentials: SourceCredentials = z
    .object({ apiKey: z.string(), accountId: z.string().optional() })
    .parse(JSON.parse(deps.decrypt(item.encryptedCredentials)));
  const page = await readDiscoveryPages({
    source: item.source,
    tasks: item.tasks,
    request: sourceRequest({
      source: item.source,
      credentials,
      signal,
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
    }),
  });
  await deps.db.transaction(async (tx) => {
    const current = await findConnector(tx, item);
    if (current.step !== item.step || signal.aborted) return;
    await checkAuthority(tx, current);
    // Before saving the page: what's stored already was known before it.
    const before = await lookupsStillNeeded(tx, item, page.before);
    const after = await lookupsStillNeeded(tx, item, page.after);
    await stageSourceRecords(tx, item, page.records);
    const tasks = [...before, ...current.tasks.slice(page.consumed), ...after];
    await enqueueConnector({ tx, boss: deps.boss }, current, {
      tasks,
      sourceAccount: page.accountId ?? current.sourceAccount,
    });
  });
}
async function finishDiscovery(
  deps: { db: Database; boss: JobQueue },
  item: MigrationConnector,
) {
  await deps.db.transaction(async (tx) => {
    // Serialize account-label assignment across concurrent reconnections.
    // A row lock: connection poolers such as Hyperdrive refuse advisory locks.
    await lockWorkspaceMoney(tx, item.workspaceId);
    const current = await findConnector(tx, item);
    if (current.step !== item.step) return;
    await checkAuthority(tx, current);
    // A final refresh must not silently retain records deleted at the source.
    await tx
      .delete(migrationConnectorRecords)
      .where(
        and(
          eq(migrationConnectorRecords.connectorId, item.id),
          eq(migrationConnectorRecords.seen, false),
        ),
      );
    const [scope] = await tx
      .select({
        account: sql<string>`md5(string_agg(${migrationConnectorRecords.externalId}, ',' order by ${migrationConnectorRecords.externalId}))`,
      })
      .from(migrationConnectorRecords)
      .where(
        and(
          eq(migrationConnectorRecords.connectorId, item.id),
          eq(migrationConnectorRecords.kind, "program"),
        ),
      );
    if (!scope?.account)
      throw new MigrationConflict(
        "No source programs were found. Check this API key's workspace access.",
      );
    await enqueueConnector({ tx, boss: deps.boss }, current, {
      phase: "reconcile",
      cursor: null,
      fingerprint: null,
      sourceAccount: await sourceAccountForSnapshot(tx, current, scope.account),
    });
  });
}
