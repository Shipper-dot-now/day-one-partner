import {
  type WEBHOOK_TEST_EVENT,
  type WebhookEventType,
  webhookWants,
} from "@dop/core";
import { type Executor, webhookDeliveries, webhookEndpoints } from "@dop/db";
import { and, eq } from "drizzle-orm";
import { jobs } from "./definitions.ts";
import { insertJob, type SendOptions, transactionDb } from "./store.ts";

/** What queues the delivery jobs: the app's JobQueue, which wakes the worker. */
export type WebhookQueue = {
  send(
    name: string,
    data: unknown,
    options?: SendOptions,
  ): Promise<string | null>;
};

export type WebhookEvent = {
  workspaceId: string;
  type: WebhookEventType | typeof WEBHOOK_TEST_EVENT;
  livemode: boolean;
  /** The event's object; built only when some endpoint wants the event. */
  data: () => Promise<unknown>;
  /** Only this endpoint, whatever it subscribed to (test events). */
  endpointId?: string;
};

/** The body every endpoint gets; its `id` is also the `webhook-id` header. */
export type WebhookPayload = {
  id: string;
  type: string;
  createdAt: string;
  workspaceId: string;
  livemode: boolean;
  data: unknown;
};

async function targetsOf(tx: Executor, event: WebhookEvent) {
  const endpoints = await tx
    .select({
      id: webhookEndpoints.id,
      eventTypes: webhookEndpoints.eventTypes,
    })
    .from(webhookEndpoints)
    .where(
      and(
        eq(webhookEndpoints.workspaceId, event.workspaceId),
        event.endpointId
          ? eq(webhookEndpoints.id, event.endpointId)
          : eq(webhookEndpoints.enabled, true),
      ),
    );
  if (event.endpointId) return endpoints;
  return endpoints.filter((endpoint) =>
    webhookWants(endpoint.eventTypes, event.type),
  );
}

/**
 * Records an event for every enabled endpoint of the workspace that wants
 * it, and queues each delivery, all in the caller's transaction: a rolled
 * back change sends nothing. A workspace with no such endpoint costs one
 * query. Pass the app's `queue` from the API so the worker wakes for the
 * jobs; inside a worker job, leaving it out is fine, as the worker runs
 * every job that's due before it stops. Returns the deliveries' ids.
 */
export async function emitWebhookEvent(
  tx: Executor,
  event: WebhookEvent,
  queue?: WebhookQueue,
): Promise<string[]> {
  const targets = await targetsOf(tx, event);
  if (targets.length === 0) return [];
  const data = await event.data();
  const createdAt = new Date().toISOString();
  const rows = targets.map((endpoint) => {
    const id = crypto.randomUUID();
    const payload: WebhookPayload = {
      id,
      type: event.type,
      createdAt,
      workspaceId: event.workspaceId,
      livemode: event.livemode,
      data,
    };
    return {
      id,
      workspaceId: event.workspaceId,
      endpointId: endpoint.id,
      eventType: event.type,
      livemode: event.livemode,
      payload,
    };
  });
  await tx.insert(webhookDeliveries).values(rows);
  for (const row of rows) {
    const job = { deliveryId: row.id };
    if (queue) {
      await queue.send(jobs.webhookDelivery.name, job, {
        db: transactionDb(tx),
      });
    } else {
      await insertJob(transactionDb(tx), jobs.webhookDelivery.name, job);
    }
  }
  return rows.map((row) => row.id);
}
