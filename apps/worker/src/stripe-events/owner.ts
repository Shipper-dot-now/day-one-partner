import {
  type Executor,
  type ProviderEvent,
  providerConnections,
  providerEvents,
  stripeConnections,
} from "@dop/db";
import { and, desc, eq, sql } from "drizzle-orm";

export type EventAccount = {
  eventId: string;
  provider: string;
  accountId: string;
  livemode: boolean;
  /** The receiving workspace, if already known. */
  workspaceId: string | null;
};

export type EventOwner = {
  workspaceId: string;
  status: "active" | "revoked";
  revocationReason: string | null;
  connectionId: string;
};

/** The stored time, to the microsecond: a JS Date would round it. */
const receivedAt = (eventId: string) =>
  sql`(select ${providerEvents.receivedAt} from ${providerEvents} where ${providerEvents.id} = ${eventId})`;

/**
 * The connection an event belongs to: the one that was connected when it
 * arrived. An account disconnected in one workspace and connected in
 * another leaves events the first received still unprocessed with the first
 * (now revoked, so they credit nothing), not with the second.
 */
export async function eventOwner(
  db: Executor,
  event: EventAccount,
): Promise<EventOwner | null> {
  // A Paddle or Polar event belongs to the workspace that received it, as
  // long as that workspace still has this account: an account moved to
  // another workspace never takes earlier events with it.
  if (event.provider === "paddle" || event.provider === "polar") {
    if (!event.workspaceId) return null;
    const [connection] = await db
      .select({
        workspaceId: providerConnections.workspaceId,
        status: providerConnections.status,
        revocationReason: providerConnections.revocationReason,
        connectionId: providerConnections.id,
      })
      .from(providerConnections)
      .where(
        and(
          eq(providerConnections.workspaceId, event.workspaceId),
          eq(providerConnections.provider, event.provider),
          eq(providerConnections.accountId, event.accountId),
          eq(providerConnections.livemode, event.livemode),
        ),
      );
    return connection ?? null;
  }
  if (event.provider !== "stripe") return null;
  const [connection] = await db
    .select({
      connectionId: stripeConnections.id,
      workspaceId: stripeConnections.workspaceId,
      status: stripeConnections.status,
      revocationReason: stripeConnections.revocationReason,
    })
    .from(stripeConnections)
    .where(
      and(
        eq(stripeConnections.stripeAccountId, event.accountId),
        eq(stripeConnections.livemode, event.livemode),
        event.workspaceId
          ? eq(stripeConnections.workspaceId, event.workspaceId)
          : undefined,
      ),
    )
    .orderBy(
      desc(
        sql`${stripeConnections.connectedAt} <= ${receivedAt(event.eventId)}`,
      ),
      desc(stripeConnections.connectedAt),
    )
    .limit(1);
  return connection ?? null;
}

/** Events about the connection itself, never a sale: they're never held. */
export const connectionEvents = new Set([
  "apps.install.deleted",
  "account.application.deauthorized",
]);

/** Check before reading facts and again at posting. A reconnect between
 * the two must never turn a skipped lookup into evidence of no credit. */
export async function processingOwner(db: Executor, event: ProviderEvent) {
  const owner = event.providerAccountId
    ? await eventOwner(db, {
        eventId: event.id,
        provider: event.provider,
        accountId: event.providerAccountId,
        livemode: event.livemode,
        workspaceId: event.workspaceId,
      })
    : null;
  if (connectionEvents.has(event.type)) return owner;
  if (
    owner?.revocationReason === "key_rejected" ||
    owner?.revocationReason === "token_rejected"
  )
    throw new Error(
      "Provider credentials were rejected. Reconnect the account to retry.",
    );
  return owner;
}
