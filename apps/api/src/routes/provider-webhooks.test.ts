import { createHmac } from "node:crypto";
import { providerEvents, queueJobs } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "../test/harness.ts";
import {
  connect,
  fake,
  owner,
  PADDLE_SECRET,
  providerApi,
  SANDBOX_KEY,
} from "../test/provider-api.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ providerFetch: providerApi });
});
beforeEach(async () => {
  fake.reset();
  await resetDatabase(t.databaseUrl);
});
afterAll(() => t.close());

describe("receiving webhooks", () => {
  function paddleDelivery(
    workspaceId: string,
    body: string,
    secret = PADDLE_SECRET,
  ) {
    const ts = Math.floor(Date.now() / 1000);
    const h1 = createHmac("sha256", secret)
      .update(`${ts}:${body}`)
      .digest("hex");
    return t.app.request(`/v1/webhooks/paddle/${workspaceId}`, {
      method: "POST",
      headers: {
        "paddle-signature": `ts=${ts};h1=${h1}`,
        "content-type": "application/json",
      },
      body,
    });
  }

  const paddleBody = JSON.stringify({
    event_id: "evt_1",
    event_type: "transaction.completed",
    occurred_at: "2026-11-09T12:00:00Z",
    notification_id: "ntf_1",
    data: { id: "txn_1", customer_id: "ctm_1" },
  });

  it("stores a signed Paddle event once and queues its processing", async () => {
    const { cookie, workspaceId } = await owner(t);
    await connect(t, { cookie, workspaceId }, "paddle", SANDBOX_KEY);
    expect((await paddleDelivery(workspaceId, paddleBody)).status).toBe(200);
    expect((await paddleDelivery(workspaceId, paddleBody)).status).toBe(200);
    const events = await t.deps.db.select().from(providerEvents);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      provider: "paddle",
      providerEventId: "evt_1",
      providerAccountId: "slr_1",
      type: "transaction.completed",
    });
    const queued = await t.deps.db
      .select()
      .from(queueJobs)
      .where(eq(queueJobs.name, "stripe-event"));
    expect(queued).toHaveLength(1);
  });

  it("keeps a Paddle event id apart per workspace, so another can't claim it first", async () => {
    const first = await owner(t);
    const second = await owner(t);
    expect(
      (await connect(t, first, "paddle", SANDBOX_KEY)).status,
    ).toBeLessThan(300);
    fake.seller = "slr_2";
    expect(
      (await connect(t, second, "paddle", SANDBOX_KEY)).status,
    ).toBeLessThan(300);
    expect((await paddleDelivery(first.workspaceId, paddleBody)).status).toBe(
      200,
    );
    expect((await paddleDelivery(second.workspaceId, paddleBody)).status).toBe(
      200,
    );
    expect((await paddleDelivery(second.workspaceId, paddleBody)).status).toBe(
      200,
    );
    const events = await t.deps.db.select().from(providerEvents);
    expect(
      events.map((e) => [e.providerEventId, e.workspaceId]).sort(),
    ).toEqual(
      [
        ["evt_1", first.workspaceId],
        ["evt_1", second.workspaceId],
      ].sort(),
    );
    const queued = await t.deps.db
      .select()
      .from(queueJobs)
      .where(eq(queueJobs.name, "stripe-event"));
    expect(queued).toHaveLength(2);
  });

  it("rejects a bad signature and ignores workspaces that aren't connected", async () => {
    const { cookie, workspaceId } = await owner(t);
    await connect(t, { cookie, workspaceId }, "paddle", SANDBOX_KEY);
    expect(
      (await paddleDelivery(workspaceId, paddleBody, "forged")).status,
    ).toBe(400);
    const unknown = await paddleDelivery("nobody", paddleBody);
    expect(await unknown.json()).toEqual({ received: false });
    expect(await t.deps.db.select().from(providerEvents)).toEqual([]);
  });

  it("stores a Polar order under the order, however often it's delivered", async () => {
    const { cookie, workspaceId } = await owner(t);
    await connect(t, { cookie, workspaceId }, "polar", "polar_oat_test");
    const body = JSON.stringify({
      type: "order.paid",
      timestamp: "2026-11-09T12:00:00Z",
      data: { id: "order-1", customer_id: "customer-1" },
    });
    const deliver = (id: string) => {
      const timestamp = String(Math.floor(Date.now() / 1000));
      const signature = `v1,${createHmac("sha256", Buffer.alloc(32, 9))
        .update(`${id}.${timestamp}.${body}`)
        .digest("base64")}`;
      return t.app.request(`/v1/webhooks/polar/${workspaceId}`, {
        method: "POST",
        headers: {
          "webhook-id": id,
          "webhook-timestamp": timestamp,
          "webhook-signature": signature,
        },
        body,
      });
    };
    expect((await deliver("msg_1")).status).toBe(200);
    expect((await deliver("msg_2")).status).toBe(200);
    const events = await t.deps.db.select().from(providerEvents);
    expect(
      events.map((e) => [e.provider, e.providerEventId, e.providerAccountId]),
    ).toEqual([["polar", "order.paid:order-1", "org-1"]]);
  });
});
