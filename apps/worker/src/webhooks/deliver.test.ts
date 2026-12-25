import { randomBytes } from "node:crypto";
import { newWebhookSecret, verifyWebhook } from "@dop/core";
import { createDb, webhookDeliveries, webhookEndpoints } from "@dop/db";
import { resetDatabase, seedWorkspace } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { emitWebhookEvent } from "@dop/queue";
import { createTokenCipher } from "@dop/stripe";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";

import { deliverWebhook, GONE_ERROR, WebhookRetry } from "./deliver.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 5 });
const cipher = createTokenCipher(randomBytes(32).toString("base64"));
const logger = createLogger("worker", "silent");
beforeEach(() => resetDatabase(url));
afterAll(() => close());

type Sent = { url: string; headers: Headers; body: string; redirect?: string };

/** An endpoint that answers `status` (or throws), recording what it got. */
function receiver(answer: number | Error) {
  const sent: Sent[] = [];
  const webhookFetch: typeof fetch = (input, init) => {
    sent.push({
      url: String(input),
      headers: new Headers(init?.headers),
      body: String(init?.body),
      ...(init?.redirect ? { redirect: init.redirect } : {}),
    });
    if (answer instanceof Error) return Promise.reject(answer);
    return Promise.resolve(new Response(null, { status: answer }));
  };
  return {
    sent,
    deps: {
      db,
      logger,
      cipher,
      webhookFetch,
      webUrl: "https://app.example.com",
    },
  };
}

async function endpointWithDelivery(options: { enabled?: boolean } = {}) {
  const { workspaceId } = await seedWorkspace(db);
  const secret = newWebhookSecret();
  const [endpoint] = await db
    .insert(webhookEndpoints)
    .values({
      workspaceId,
      url: "https://hooks.example.com/in",
      secretCiphertext: cipher.encrypt(secret),
      enabled: options.enabled ?? true,
    })
    .returning();
  if (!endpoint) throw new Error("no endpoint");
  const [deliveryId] = await emitWebhookEvent(db, {
    workspaceId,
    type: "webhook.test",
    livemode: false,
    endpointId: endpoint.id,
    data: () => Promise.resolve({ hello: "world" }),
  });
  if (!deliveryId) throw new Error("no delivery");
  return { workspaceId, endpoint, secret, deliveryId };
}

const run = (deliveryId: string, retryCount = 0) => ({
  deliveryId,
  retryCount,
  retryLimit: 7,
  signal: new AbortController().signal,
});

async function deliveryRow(id: string) {
  const [row] = await db
    .select()
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.id, id));
  return row;
}

describe("delivering webhooks", () => {
  it("posts the signed event once and records it delivered", async () => {
    const { workspaceId, secret, deliveryId } = await endpointWithDelivery();
    const { sent, deps } = receiver(204);
    expect(await deliverWebhook(deps, run(deliveryId))).toBe("delivered");

    const [request] = sent;
    if (!request) throw new Error("nothing sent");
    expect(request.url).toBe("https://hooks.example.com/in");
    expect(request.redirect).toBe("manual");
    expect(request.headers.get("content-type")).toBe("application/json");
    expect(request.headers.get("webhook-id")).toBe(deliveryId);
    expect(JSON.parse(request.body)).toEqual({
      id: deliveryId,
      type: "webhook.test",
      createdAt: expect.any(String),
      workspaceId,
      livemode: false,
      data: { hello: "world" },
    });
    const timestamp = Number(request.headers.get("webhook-timestamp"));
    expect(Math.abs(timestamp - Date.now() / 1000)).toBeLessThan(5);
    expect(
      await verifyWebhook(secret, {
        id: deliveryId,
        timestamp,
        body: request.body,
        signature: request.headers.get("webhook-signature") ?? "",
      }),
    ).toBe(true);
    expect(await deliveryRow(deliveryId)).toMatchObject({
      status: "delivered",
      attempts: 1,
      lastStatusCode: 204,
      lastError: null,
      deliveredAt: expect.any(Date),
    });
    // A repeated job sends nothing more.
    expect(await deliverWebhook(deps, run(deliveryId))).toBe("already_done");
    expect(sent).toHaveLength(1);
  });

  it("turns the endpoint off when it answers 410 Gone", async () => {
    const { endpoint, deliveryId } = await endpointWithDelivery();
    const { sent, deps } = receiver(410);
    expect(await deliverWebhook(deps, run(deliveryId))).toBe("failed");
    expect(sent).toHaveLength(1);
    expect(await deliveryRow(deliveryId)).toMatchObject({
      status: "failed",
      lastStatusCode: 410,
      lastError: GONE_ERROR,
      nextAttemptAt: null,
    });
    const [after] = await db
      .select({ enabled: webhookEndpoints.enabled })
      .from(webhookEndpoints)
      .where(eq(webhookEndpoints.id, endpoint.id));
    expect(after?.enabled).toBe(false);
  });

  it("retries a 500 or a network error, until the tries run out", async () => {
    const { deliveryId } = await endpointWithDelivery();
    await expect(
      deliverWebhook(receiver(500).deps, run(deliveryId)),
    ).rejects.toThrow(WebhookRetry);
    expect(await deliveryRow(deliveryId)).toMatchObject({
      status: "pending",
      attempts: 1,
      lastStatusCode: 500,
      lastError: "Answered 500.",
      nextAttemptAt: expect.any(Date),
    });
    await expect(
      deliverWebhook(
        receiver(new TypeError("fetch failed")).deps,
        run(deliveryId, 1),
      ),
    ).rejects.toThrow(WebhookRetry);
    expect(await deliveryRow(deliveryId)).toMatchObject({
      attempts: 2,
      lastStatusCode: null,
      lastError: "Couldn't connect: fetch failed",
    });
    expect(await deliverWebhook(receiver(429).deps, run(deliveryId, 7))).toBe(
      "failed",
    );
    expect(await deliveryRow(deliveryId)).toMatchObject({
      status: "failed",
      attempts: 3,
      lastStatusCode: 429,
      nextAttemptAt: null,
    });
  });

  it("fails a 400 or a redirect at once, without retrying", async () => {
    const first = await endpointWithDelivery();
    expect(
      await deliverWebhook(receiver(400).deps, run(first.deliveryId)),
    ).toBe("failed");
    expect(await deliveryRow(first.deliveryId)).toMatchObject({
      status: "failed",
      lastStatusCode: 400,
      attempts: 1,
    });
    const second = await endpointWithDelivery();
    expect(
      await deliverWebhook(receiver(301).deps, run(second.deliveryId)),
    ).toBe("failed");
    expect((await deliveryRow(second.deliveryId))?.lastError).toContain(
      "redirects aren't followed",
    );
  });

  it("stops a disabled endpoint's events but still sends a requested test", async () => {
    const { workspaceId, endpoint, deliveryId } = await endpointWithDelivery({
      enabled: false,
    });
    const { sent, deps } = receiver(200);
    expect(await deliverWebhook(deps, run(deliveryId))).toBe("delivered");
    const [other] = await db
      .insert(webhookDeliveries)
      .values({
        id: crypto.randomUUID(),
        workspaceId,
        endpointId: endpoint.id,
        eventType: "payout.paid",
        livemode: false,
        payload: {},
      })
      .returning();
    if (!other) throw new Error("no delivery");
    expect(await deliverWebhook(deps, run(other.id))).toBe("failed");
    expect(sent).toHaveLength(1);
    expect((await deliveryRow(other.id))?.lastError).toBe(
      "The endpoint was disabled.",
    );
    expect(await deliverWebhook(deps, run(crypto.randomUUID()))).toBe("gone");
  });
});
