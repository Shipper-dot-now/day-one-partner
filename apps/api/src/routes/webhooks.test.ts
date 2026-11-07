import { webhookDeliveries, webhookEndpoints } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { jobs } from "@dop/queue";
import { z } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  addMember,
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { asUser, parsed } from "../test/programs.ts";
import {
  CreatedWebhookEndpointJson,
  WebhookDeliveryJson,
  WebhookEndpointJson,
} from "../webhooks/json.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

const List = z.object({ endpoints: z.array(WebhookEndpointJson) });
const Deliveries = z.object({ deliveries: z.array(WebhookDeliveryJson) });

async function owner() {
  const cookie = await signUp(t.app, `owner-${crypto.randomUUID()}@x.test`);
  const workspaceId = await createWorkspace(
    t.app,
    cookie,
    `ws-${crypto.randomUUID()}`,
  );
  return {
    cookie,
    workspaceId,
    base: `/v1/workspaces/${workspaceId}/webhooks`,
  };
}

function create(
  o: { cookie: string; base: string },
  body: Record<string, unknown> = {},
) {
  return t.app.request(
    o.base,
    asUser(o.cookie, "POST", { url: "https://hooks.example.com/dop", ...body }),
  );
}

describe("webhook endpoints", () => {
  it("shows the secret once, keeps it encrypted and lists the endpoint without it", async () => {
    const o = await owner();
    const created = await parsed(
      create(o, {
        description: "Zapier",
        eventTypes: ["payout.paid", "payout.paid", "commission.created"],
      }),
      CreatedWebhookEndpointJson,
    );
    expect(created.secret).toMatch(/^whsec_/);
    expect(created.endpoint).toMatchObject({
      url: "https://hooks.example.com/dop",
      description: "Zapier",
      eventTypes: ["payout.paid", "commission.created"],
      enabled: true,
    });

    const [row] = await t.deps.db
      .select()
      .from(webhookEndpoints)
      .where(eq(webhookEndpoints.id, created.endpoint.id));
    expect(row?.secretCiphertext).not.toContain(created.secret);
    expect(t.cipher.decrypt(row?.secretCiphertext ?? "")).toBe(created.secret);

    const list = await t.app.request(o.base, asUser(o.cookie, "GET"));
    const text = await list.text();
    expect(text).not.toContain(created.secret);
    expect(List.parse(JSON.parse(text)).endpoints).toEqual([created.endpoint]);
    const one = await t.app.request(
      `${o.base}/${created.endpoint.id}`,
      asUser(o.cookie, "GET"),
    );
    expect(await one.json()).toEqual(created.endpoint);
  });

  it("changes, rolls and deletes an endpoint", async () => {
    const o = await owner();
    const { endpoint, secret } = await parsed(
      create(o),
      CreatedWebhookEndpointJson,
    );
    const path = `${o.base}/${endpoint.id}`;
    const changed = await parsed(
      t.app.request(
        path,
        asUser(o.cookie, "PATCH", {
          url: "https://other.example.com/in",
          description: "",
          eventTypes: ["affiliate.created"],
          enabled: false,
        }),
      ),
      WebhookEndpointJson,
    );
    expect(changed).toMatchObject({
      url: "https://other.example.com/in",
      description: null,
      eventTypes: ["affiliate.created"],
      enabled: false,
    });

    const rolled = await t.app.request(
      `${path}/secret`,
      asUser(o.cookie, "POST"),
    );
    const { secret: next } = z
      .object({ secret: z.string() })
      .parse(await rolled.json());
    expect(next).toMatch(/^whsec_/);
    expect(next).not.toBe(secret);
    const [row] = await t.deps.db
      .select()
      .from(webhookEndpoints)
      .where(eq(webhookEndpoints.id, endpoint.id));
    expect(t.cipher.decrypt(row?.secretCiphertext ?? "")).toBe(next);

    const removed = await t.app.request(path, asUser(o.cookie, "DELETE"));
    expect(removed.status).toBe(204);
    expect((await t.app.request(path, asUser(o.cookie, "GET"))).status).toBe(
      404,
    );
    expect((await t.app.request(path, asUser(o.cookie, "DELETE"))).status).toBe(
      404,
    );
  });

  it("refuses addresses that aren't public https URLs, explaining why", async () => {
    const o = await owner();
    for (const url of [
      "http://hooks.example.com",
      "https://localhost:3000/hook",
      "https://10.0.0.8/hook",
      "https://db.internal/hook",
      "nonsense",
    ]) {
      const response = await create(o, { url });
      expect(response.status, url).toBe(422);
      expect(await response.json()).toMatchObject({
        error: "invalid_url",
        problems: [expect.any(String)],
      });
    }
    const { endpoint } = await parsed(create(o), CreatedWebhookEndpointJson);
    const patched = await t.app.request(
      `${o.base}/${endpoint.id}`,
      asUser(o.cookie, "PATCH", { url: "https://printer.local/x" }),
    );
    expect(patched.status).toBe(422);
    const unknownEvent = await create(o, { eventTypes: ["user.deleted"] });
    expect(unknownEvent.status).toBe(400);
  });

  it("lets admins manage endpoints, but not members or other workspaces", async () => {
    const o = await owner();
    const admin = await addMember(t, {
      workspaceId: o.workspaceId,
      email: `admin-${crypto.randomUUID()}@x.test`,
      role: "admin",
    });
    const member = await addMember(t, {
      workspaceId: o.workspaceId,
      email: `member-${crypto.randomUUID()}@x.test`,
      role: "member",
    });
    expect((await create({ ...o, cookie: admin })).status).toBe(201);
    expect((await create({ ...o, cookie: member })).status).toBe(403);
    expect((await t.app.request(o.base, asUser(member, "GET"))).status).toBe(
      403,
    );

    const { endpoint } = await parsed(create(o), CreatedWebhookEndpointJson);
    const other = await owner();
    const theirs = `${other.base}/${endpoint.id}`;
    for (const [method, suffix] of [
      ["GET", ""],
      ["PATCH", ""],
      ["DELETE", ""],
      ["POST", "/secret"],
      ["POST", "/test"],
      ["GET", "/deliveries"],
    ] as const) {
      const response = await t.app.request(
        `${theirs}${suffix}`,
        asUser(other.cookie, method, method === "PATCH" ? {} : undefined),
      );
      expect(response.status, `${method} ${suffix}`).toBe(404);
    }
  });

  it("queues a test event and lists it among the endpoint's deliveries", async () => {
    const o = await owner();
    const { endpoint } = await parsed(
      create(o, { eventTypes: ["payout.paid"], enabled: false }),
      CreatedWebhookEndpointJson,
    );
    const path = `${o.base}/${endpoint.id}`;
    const sent = await t.app.request(`${path}/test`, asUser(o.cookie, "POST"));
    expect(sent.status).toBe(202);
    const delivery = WebhookDeliveryJson.parse(await sent.json());
    expect(delivery).toMatchObject({
      eventType: "webhook.test",
      status: "pending",
      attempts: 0,
      livemode: false,
      payload: {
        id: delivery.id,
        type: "webhook.test",
        workspaceId: o.workspaceId,
        livemode: false,
        data: { endpointId: endpoint.id },
      },
    });
    const queued = await t.deps.boss.findJobs<{ deliveryId: string }>(
      jobs.webhookDelivery.name,
    );
    expect(queued.map((job) => job.data.deliveryId)).toContain(delivery.id);

    const log = await parsed(
      t.app.request(`${path}/deliveries`, asUser(o.cookie, "GET")),
      Deliveries,
    );
    expect(log.deliveries.map((d) => d.id)).toEqual([delivery.id]);

    // Deleting the endpoint takes its log with it.
    await t.app.request(path, asUser(o.cookie, "DELETE"));
    expect(
      await t.deps.db
        .select()
        .from(webhookDeliveries)
        .where(eq(webhookDeliveries.id, delivery.id)),
    ).toEqual([]);
  });
});
