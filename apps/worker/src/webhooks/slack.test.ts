import { randomBytes } from "node:crypto";
import { newWebhookSecret } from "@dop/core";
import {
  createDb,
  programs,
  webhookDeliveries,
  webhookEndpoints,
} from "@dop/db";
import { resetDatabase, seedWorkspace } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { emitWebhookEvent } from "@dop/queue";
import { createTokenCipher } from "@dop/stripe";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { deliverWebhook } from "./deliver.ts";
import { SLACK_GONE_ERROR } from "./slack.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 5 });
const cipher = createTokenCipher(randomBytes(32).toString("base64"));
const logger = createLogger("worker", "silent");
const webUrl = "https://app.example.com";
beforeEach(() => resetDatabase(url));
afterAll(() => close());

const SLACK_URL = "https://hooks.slack.com/services/T0001/B0002/abc123";

/** Slack answering `status`, keeping what was posted. */
function slack(status: number) {
  const sent: { url: string; body: string }[] = [];
  const webhookFetch: typeof fetch = (input, init) => {
    sent.push({ url: String(input), body: String(init?.body) });
    return Promise.resolve(new Response("ok", { status }));
  };
  return { sent, deps: { db, logger, cipher, webhookFetch, webUrl } };
}

async function slackChannelWith(type: string, data: object) {
  const { workspaceId } = await seedWorkspace(db);
  const [program] = await db
    .insert(programs)
    .values({
      workspaceId,
      name: "Acme Partners",
      slug: `acme-${crypto.randomUUID()}`,
      websiteUrl: "https://example.com",
      commissionType: "percentage",
      commissionBasisPoints: 2_000,
    })
    .returning();
  if (!program) throw new Error("no program");
  const [endpoint] = await db
    .insert(webhookEndpoints)
    .values({
      workspaceId,
      url: SLACK_URL,
      kind: "slack",
      secretCiphertext: cipher.encrypt(newWebhookSecret()),
    })
    .returning();
  if (!endpoint) throw new Error("no endpoint");
  const [deliveryId] = await emitWebhookEvent(db, {
    workspaceId,
    type: type as "affiliate.created",
    livemode: false,
    data: () => Promise.resolve({ ...data, programId: program.id }),
  });
  if (!deliveryId) throw new Error("no delivery");
  return { workspaceId, endpoint, deliveryId };
}

const run = (deliveryId: string) => ({
  deliveryId,
  retryCount: 0,
  retryLimit: 7,
  signal: new AbortController().signal,
});

describe("delivering to a Slack channel", () => {
  it("posts the event as a Slack message naming its program", async () => {
    const { workspaceId, deliveryId } = await slackChannelWith(
      "affiliate.created",
      { name: "Dana Rivers", email: "dana@example.com", status: "pending" },
    );
    const { sent, deps } = slack(200);
    expect(await deliverWebhook(deps, run(deliveryId))).toBe("delivered");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe(SLACK_URL);
    const message = JSON.parse(sent[0]?.body ?? "{}");
    expect(message.text).toBe(
      "New affiliate application: Dana Rivers (dana@example.com) applied.",
    );
    expect(message.blocks[1].elements[0].text).toBe(
      `Acme Partners · <${webUrl}/workspaces/${workspaceId}/affiliates|Open in Day 1 Partner>`,
    );
    // The log keeps the event itself, as a webhook would have got it.
    const [row] = await db
      .select()
      .from(webhookDeliveries)
      .where(eq(webhookDeliveries.id, deliveryId));
    expect(row?.payload).toMatchObject({ type: "affiliate.created" });
  });

  it("turns the channel off when Slack says its webhook is gone", async () => {
    for (const status of [404, 410]) {
      await resetDatabase(url);
      const { endpoint, deliveryId } = await slackChannelWith("payout.paid", {
        affiliate: { name: "Dana", email: "d@x.com" },
        amount: { amount: "500", currency: "USD" },
      });
      const { deps } = slack(status);
      expect(await deliverWebhook(deps, run(deliveryId))).toBe("failed");
      const [row] = await db
        .select()
        .from(webhookDeliveries)
        .where(eq(webhookDeliveries.id, deliveryId));
      expect(row).toMatchObject({
        status: "failed",
        lastError: SLACK_GONE_ERROR,
      });
      const [after] = await db
        .select({ enabled: webhookEndpoints.enabled })
        .from(webhookEndpoints)
        .where(eq(webhookEndpoints.id, endpoint.id));
      expect(after?.enabled, String(status)).toBe(false);
    }
  });
});
