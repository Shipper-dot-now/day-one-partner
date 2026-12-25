import { newWebhookSecret, WEBHOOK_TEST_EVENT } from "@dop/core";
import {
  type Database,
  organization,
  type WebhookDelivery,
  type WebhookEndpoint,
  webhookDeliveries,
  webhookEndpoints,
} from "@dop/db";
import { emitWebhookEvent, type JobQueue } from "@dop/queue";
import type { TokenCipher } from "@dop/stripe";
import { and, count, desc, eq } from "drizzle-orm";

/** Enough for every system a company wires up, few enough to review. */
export const MAX_ENDPOINTS_PER_WORKSPACE = 20;
/** How many recent deliveries an endpoint's log shows. */
export const DELIVERY_LOG_SIZE = 50;

type Scope = { workspaceId: string; endpointId: string };

export type EndpointKind = WebhookEndpoint["kind"];

export type EndpointFields = {
  url: string;
  description: string | null;
  eventTypes: string[];
  enabled: boolean;
};

const ofEndpoint = (scope: Scope) =>
  and(
    eq(webhookEndpoints.id, scope.endpointId),
    eq(webhookEndpoints.workspaceId, scope.workspaceId),
  );

export function listEndpoints(
  db: Database,
  workspaceId: string,
): Promise<WebhookEndpoint[]> {
  return db
    .select()
    .from(webhookEndpoints)
    .where(eq(webhookEndpoints.workspaceId, workspaceId))
    .orderBy(desc(webhookEndpoints.createdAt));
}

export async function findEndpoint(
  db: Database,
  scope: Scope,
): Promise<WebhookEndpoint | null> {
  const [endpoint] = await db
    .select()
    .from(webhookEndpoints)
    .where(ofEndpoint(scope));
  return endpoint ?? null;
}

/**
 * Adds an endpoint with a new signing secret, returned in plain text this
 * once; null when the workspace already has the most endpoints allowed.
 */
export function createEndpoint(
  { db, cipher }: { db: Database; cipher: TokenCipher },
  input: EndpointFields & {
    workspaceId: string;
    userId: string;
    kind: EndpointKind;
  },
): Promise<{ endpoint: WebhookEndpoint; secret: string } | null> {
  const secret = newWebhookSecret();
  return db.transaction(async (tx) => {
    // Holds other creates in this workspace until this one commits, so two
    // at once can't both pass the count.
    await tx
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.id, input.workspaceId))
      .for("update");
    const [{ total } = { total: 0 }] = await tx
      .select({ total: count() })
      .from(webhookEndpoints)
      .where(eq(webhookEndpoints.workspaceId, input.workspaceId));
    if (total >= MAX_ENDPOINTS_PER_WORKSPACE) return null;
    const [endpoint] = await tx
      .insert(webhookEndpoints)
      .values({
        workspaceId: input.workspaceId,
        url: input.url,
        kind: input.kind,
        description: input.description,
        eventTypes: input.eventTypes,
        enabled: input.enabled,
        secretCiphertext: cipher.encrypt(secret),
        createdByUserId: input.userId,
      })
      .returning();
    if (!endpoint) throw new Error("The webhook endpoint wasn't saved");
    return { endpoint, secret };
  });
}

export async function updateEndpoint(
  db: Database,
  scope: Scope,
  changes: Partial<EndpointFields>,
): Promise<WebhookEndpoint | null> {
  if (Object.keys(changes).length === 0) return findEndpoint(db, scope);
  const [endpoint] = await db
    .update(webhookEndpoints)
    .set(changes)
    .where(ofEndpoint(scope))
    .returning();
  return endpoint ?? null;
}

/** Deletes an endpoint and its delivery log; queued retries find nothing. */
export async function deleteEndpoint(
  db: Database,
  scope: Scope,
): Promise<boolean> {
  const deleted = await db
    .delete(webhookEndpoints)
    .where(ofEndpoint(scope))
    .returning({ id: webhookEndpoints.id });
  return deleted.length > 0;
}

/**
 * Replaces the signing secret at once: deliveries from now on, retries
 * included, are signed with the new one. Returns it this once.
 */
export async function rollSecret(
  { db, cipher }: { db: Database; cipher: TokenCipher },
  scope: Scope,
): Promise<string | null> {
  const secret = newWebhookSecret();
  const rolled = await db
    .update(webhookEndpoints)
    .set({ secretCiphertext: cipher.encrypt(secret) })
    .where(ofEndpoint(scope))
    .returning({ id: webhookEndpoints.id });
  return rolled.length > 0 ? secret : null;
}

export function listDeliveries(
  db: Database,
  scope: Scope,
): Promise<WebhookDelivery[]> {
  return db
    .select()
    .from(webhookDeliveries)
    .where(
      and(
        eq(webhookDeliveries.endpointId, scope.endpointId),
        eq(webhookDeliveries.workspaceId, scope.workspaceId),
      ),
    )
    .orderBy(desc(webhookDeliveries.createdAt))
    .limit(DELIVERY_LOG_SIZE);
}

/**
 * Queues a `webhook.test` event to one endpoint, enabled or not, so its
 * owner can check their receiver. Null when there's no such endpoint.
 */
export function sendTestEvent(
  { db, boss, livemode }: { db: Database; boss: JobQueue; livemode: boolean },
  scope: Scope,
): Promise<WebhookDelivery | null> {
  return db.transaction(async (tx) => {
    const [endpoint] = await tx
      .select({ id: webhookEndpoints.id })
      .from(webhookEndpoints)
      .where(ofEndpoint(scope));
    if (!endpoint) return null;
    const [id] = await emitWebhookEvent(
      tx,
      {
        workspaceId: scope.workspaceId,
        type: WEBHOOK_TEST_EVENT,
        livemode,
        endpointId: endpoint.id,
        data: () =>
          Promise.resolve({
            message: "A test event from Day One Partner.",
            endpointId: endpoint.id,
          }),
      },
      boss,
    );
    const [delivery] = id
      ? await tx
          .select()
          .from(webhookDeliveries)
          .where(eq(webhookDeliveries.id, id))
      : [];
    if (!delivery) throw new Error("The test delivery wasn't recorded");
    return delivery;
  });
}
