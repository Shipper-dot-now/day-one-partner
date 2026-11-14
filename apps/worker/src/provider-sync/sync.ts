import { type Database, providerConnections } from "@dop/db";
import type { Logger } from "@dop/logger";
import {
  connectionCredentials,
  ProviderAuthError,
  type ProviderClients,
  type ProviderEventInput,
  ProviderRateLimitError,
  recordProviderEvent,
  revokeProviderConnection,
} from "@dop/providers";
import type { JobQueue } from "@dop/queue";
import type { TokenCipher } from "@dop/stripe";
import { and, asc, eq } from "drizzle-orm";
import { syncPaddle } from "./paddle.ts";
import { syncPolar } from "./polar.ts";

export type ProviderSyncDeps = {
  db: Database;
  boss: JobQueue;
  logger: Logger;
  cipher: TokenCipher;
  providerClients: ProviderClients;
};

/** Each catch-up reads a little before the last one ended, for late writes. */
const OVERLAP_MS = 15 * 60 * 1000;

export type SyncResult = "synced" | "revoked" | "rate_limited" | "skipped";

/** Every active Paddle and Polar connection, longest unsynced first. */
export async function providerConnectionsToSync(
  db: Database,
): Promise<string[]> {
  const rows = await db
    .select({ id: providerConnections.id })
    .from(providerConnections)
    .where(eq(providerConnections.status, "active"))
    .orderBy(asc(providerConnections.syncedAt));
  return rows.map((row) => row.id);
}

/**
 * Stores whatever a connection's webhook missed since its last catch-up,
 * each event queued for processing like a delivered one. A key the
 * provider refuses ends the connection (Setup check then says why); a
 * rate limit leaves the rest for the next run.
 */
export async function syncProviderConnection(
  deps: ProviderSyncDeps,
  connectionId: string,
  now = new Date(),
): Promise<SyncResult> {
  const [connection] = await deps.db
    .select()
    .from(providerConnections)
    .where(
      and(
        eq(providerConnections.id, connectionId),
        eq(providerConnections.status, "active"),
      ),
    );
  const credentials =
    connection && connectionCredentials(deps.cipher, connection);
  if (!connection || !credentials) return "skipped";
  const since = connection.syncedThrough ?? connection.connectedAt;
  const input = {
    from: new Date(since.getTime() - OVERLAP_MS),
    accountId: connection.accountId,
    workspaceId: connection.workspaceId,
    livemode: connection.livemode,
    record: (event: ProviderEventInput) =>
      deps.db.transaction((tx) =>
        recordProviderEvent(tx, { boss: deps.boss, event }),
      ),
  };
  try {
    const outcome =
      connection.provider === "paddle"
        ? await syncPaddle(
            deps.providerClients.paddle(credentials.apiKey),
            input,
          )
        : await syncPolar(
            deps.providerClients.polar(credentials.apiKey, connection.livemode),
            input,
          );
    await deps.db
      .update(providerConnections)
      .set({ syncedThrough: outcome.through ?? now, syncedAt: now })
      .where(
        and(
          eq(providerConnections.id, connection.id),
          eq(providerConnections.status, "active"),
        ),
      );
    deps.logger.info(
      { connectionId, provider: connection.provider, stored: outcome.stored },
      "provider catch-up",
    );
    return "synced";
  } catch (error) {
    if (error instanceof ProviderAuthError) {
      await revokeProviderConnection(deps.db, {
        connectionId,
        reason: "key_rejected",
        at: now,
      });
      deps.logger.warn(
        { connectionId, provider: connection.provider, status: error.status },
        "provider refused the key; connection ended",
      );
      return "revoked";
    }
    if (error instanceof ProviderRateLimitError) return "rate_limited";
    throw error;
  }
}
