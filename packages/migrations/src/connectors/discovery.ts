import {
  type Database,
  type MigrationConnector,
  migrationConnectorRecords,
} from "@dop/db";
import type { PgBoss } from "@dop/queue";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { fingerprint, MigrationConflict } from "../records.ts";
import { sourceAdapter } from "./registry.ts";
import { sourceAccountForSnapshot } from "./source-account.ts";
import { stageSourceRecord } from "./stage.ts";
import { checkAuthority, enqueueConnector, findConnector } from "./store.ts";
import { sourceRequest } from "./transport.ts";
import type { SourceCredentials } from "./types.ts";

export async function discoverPage(
  deps: {
    db: Database;
    boss: PgBoss;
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
  const page = await sourceAdapter(item.source).readPage({
    task,
    request: sourceRequest({
      source: item.source,
      credentials,
      signal,
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
    }),
  });
  if (page.next && JSON.stringify(page.next) === JSON.stringify(task))
    throw new MigrationConflict(
      "The source API repeated its pagination cursor. Check the source account or use exports.",
    );
  if (page.next && page.records.length) {
    const hash = fingerprint(page.records);
    if (task.context?.previousPageHash === hash)
      throw new MigrationConflict(
        "The source repeated a page instead of advancing. Check source API pagination before retrying.",
      );
    page.next.context = { ...page.next.context, previousPageHash: hash };
  }
  await deps.db.transaction(async (tx) => {
    const current = await findConnector(tx, item);
    if (current.step !== item.step || signal.aborted) return;
    await checkAuthority(tx, current);
    for (const data of page.records) await stageSourceRecord(tx, item, data);
    const tasks = [
      ...(page.tasks ?? []),
      ...(page.next ? [page.next] : []),
      ...current.tasks.slice(1),
    ];
    await enqueueConnector({ tx, boss: deps.boss }, current, {
      tasks,
      sourceAccount: page.accountId ?? current.sourceAccount,
    });
  });
}
async function finishDiscovery(
  deps: { db: Database; boss: PgBoss },
  item: MigrationConnector,
) {
  await deps.db.transaction(async (tx) => {
    // Serialize account-label assignment across concurrent reconnections.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`migration-source:${item.workspaceId}:${item.source}`}, 0))`,
    );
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
