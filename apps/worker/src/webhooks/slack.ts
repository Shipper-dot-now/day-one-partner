import { slackMessage } from "@dop/core";
import { type Database, programs, type WebhookDelivery } from "@dop/db";
import { eq } from "drizzle-orm";

/** The stored event, as the worker reads it back. */
type StoredEvent = {
  type: string;
  workspaceId: string;
  data?: Record<string, unknown>;
};

/** The name of the event's program, when its object has one. */
async function programNameOf(db: Database, data: Record<string, unknown>) {
  const programId = data.programId;
  if (typeof programId !== "string") return null;
  const [program] = await db
    .select({ name: programs.name })
    .from(programs)
    .where(eq(programs.id, programId));
  return program?.name ?? null;
}

/**
 * The body posted to a Slack channel for one delivery: the stored event,
 * the same one a webhook would get, as a Slack message.
 */
export async function slackBody(
  db: Database,
  delivery: Pick<WebhookDelivery, "payload">,
  webUrl: string,
): Promise<string> {
  const event = delivery.payload as StoredEvent;
  const data = event.data ?? {};
  const message = slackMessage(
    { type: event.type, data },
    {
      webUrl,
      workspaceId: event.workspaceId,
      programName: await programNameOf(db, data),
    },
  );
  return JSON.stringify(message);
}

/**
 * Slack's answer when the incoming webhook is gone for good: 404 (removed,
 * or its app uninstalled) or 410 (the channel was archived).
 */
export const SLACK_GONE_ERROR =
  "Slack says this channel's webhook no longer works (removed, or the channel was archived), so it was turned off. Add the channel again with a new webhook address.";
