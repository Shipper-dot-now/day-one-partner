import { type Database, providerEvents } from "@dop/db";
import { and, eq, isNull, sql } from "drizzle-orm";
import { eventOwner } from "./owner.ts";

/** Events about the connection itself, never a sale: they're never held. */
const NEVER_HELD = new Set([
  "apps.install.deleted",
  "account.application.deauthorized",
]);

/** Whether a workspace's tracking is paused for not paying, at a time. */
export type IsPaused = (workspaceId: string, at: Date) => Promise<boolean>;

/**
 * Holds a stored event, unprocessed, while its workspace's tracking is
 * paused for not paying; true if it was held. Held events are processed in
 * order once the workspace pays (resumeHeldEvents), so nothing is lost.
 */
export async function holdIfPaused(
  db: Database,
  input: { eventId: string; paused: IsPaused; now: Date },
): Promise<boolean> {
  const [event] = await db
    .select({
      type: providerEvents.type,
      provider: providerEvents.provider,
      accountId: providerEvents.providerAccountId,
      livemode: providerEvents.livemode,
      workspaceId: providerEvents.workspaceId,
      processedAt: providerEvents.processedAt,
    })
    .from(providerEvents)
    .where(eq(providerEvents.id, input.eventId));
  if (!event?.accountId || event.processedAt || NEVER_HELD.has(event.type)) {
    return false;
  }
  const connection = await eventOwner(db, {
    eventId: input.eventId,
    provider: event.provider,
    accountId: event.accountId,
    livemode: event.livemode,
    workspaceId: event.workspaceId,
  });
  if (connection?.status !== "active") return false;
  if (!(await input.paused(connection.workspaceId, input.now))) return false;
  await db
    .update(providerEvents)
    .set({
      heldAt: sql`coalesce(${providerEvents.heldAt}, ${input.now.toISOString()}::timestamptz)`,
    })
    .where(
      and(
        eq(providerEvents.id, input.eventId),
        isNull(providerEvents.processedAt),
      ),
    );
  return true;
}
