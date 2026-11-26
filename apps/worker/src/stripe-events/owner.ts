import {
  type Executor,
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
  /** Paddle and Polar: the workspace that received it (see recordProviderEvent). */
  workspaceId: string | null;
};

export type EventOwner = {
  workspaceId: string;
  status: "active" | "revoked";
  /** The Paddle or Polar connection; null for Stripe. */
  providerConnectionId: string | null;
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
        providerConnectionId: providerConnections.id,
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
      workspaceId: stripeConnections.workspaceId,
      status: stripeConnections.status,
    })
    .from(stripeConnections)
    .where(
      and(
        eq(stripeConnections.stripeAccountId, event.accountId),
        eq(stripeConnections.livemode, event.livemode),
      ),
    )
    .orderBy(
      desc(
        sql`${stripeConnections.connectedAt} <= ${receivedAt(event.eventId)}`,
      ),
      desc(stripeConnections.connectedAt),
    )
    .limit(1);
  return connection ? { ...connection, providerConnectionId: null } : null;
}
