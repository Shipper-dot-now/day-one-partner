import type { SetupFacts } from "@dop/core";
import {
  clicks,
  type Database,
  programs,
  providerConnections,
  providerEvents,
  type StripeConnection,
  scriptSightings,
} from "@dop/db";
import { and, count, eq, isNotNull, isNull, max } from "drizzle-orm";
import { loadHandoffFacts } from "./load-handoff.ts";

async function eventCounts(
  db: Database,
  { workspaceId, livemode }: { workspaceId: string; livemode: boolean },
): Promise<SetupFacts["events"]> {
  const scope = and(
    eq(providerEvents.workspaceId, workspaceId),
    eq(providerEvents.livemode, livemode),
  );
  const [all] = await db
    .select({
      received: count(),
      lastReceivedAt: max(providerEvents.receivedAt),
    })
    .from(providerEvents)
    .where(scope);
  const [failed] = await db
    .select({ failed: count() })
    .from(providerEvents)
    .where(
      and(
        scope,
        isNull(providerEvents.processedAt),
        isNotNull(providerEvents.lastError),
      ),
    );
  return {
    received: all?.received ?? 0,
    failed: failed?.failed ?? 0,
    lastReceivedAt: all?.lastReceivedAt ?? null,
  };
}

/** Everything "Check my setup" looks at, for one workspace in one mode. */
export async function loadSetupFacts(
  db: Database,
  input: {
    workspaceId: string;
    livemode: boolean;
    connection: StripeConnection | null;
    now: Date;
  },
): Promise<SetupFacts> {
  const { workspaceId, connection } = input;
  const [websites, sightings, [clickTotals], events, providers, handoff] =
    await Promise.all([
      db
        .select({ url: programs.websiteUrl })
        .from(programs)
        .where(eq(programs.workspaceId, workspaceId)),
      db
        .select({
          host: scriptSightings.host,
          lastSeenAt: scriptSightings.lastSeenAt,
        })
        .from(scriptSightings)
        .where(eq(scriptSightings.workspaceId, workspaceId)),
      db
        .select({ total: count(), lastAt: max(clicks.createdAt) })
        .from(clicks)
        .where(eq(clicks.workspaceId, workspaceId)),
      eventCounts(db, input),
      db
        .select({
          provider: providerConnections.provider,
          accountName: providerConnections.accountName,
          status: providerConnections.status,
          revocationReason: providerConnections.revocationReason,
          connectedAt: providerConnections.connectedAt,
          syncedAt: providerConnections.syncedAt,
        })
        .from(providerConnections)
        .where(
          and(
            eq(providerConnections.workspaceId, workspaceId),
            eq(providerConnections.livemode, input.livemode),
          ),
        ),
      loadHandoffFacts(db, input),
    ]);
  return {
    now: input.now,
    websites: websites.map((w) => w.url),
    sightings,
    stripe: connection && {
      status: connection.status,
      method: connection.method,
      revocationReason: connection.revocationReason,
      connectedAt: connection.connectedAt,
      eventsSyncedAt: connection.eventsSyncedAt,
    },
    providers,
    events,
    clicks: {
      total: clickTotals?.total ?? 0,
      lastAt: clickTotals?.lastAt ?? null,
    },
    handoff,
  };
}
