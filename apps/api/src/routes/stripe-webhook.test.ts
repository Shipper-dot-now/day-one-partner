import { providerEvents } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { jobs } from "@dop/queue";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createTestApp,
  type TestApp,
  WEBHOOK_SECRET,
} from "../test/harness.ts";

let t: TestApp;
let sql: postgres.Sql;
beforeAll(async () => {
  t = await createTestApp();
  sql = postgres(t.databaseUrl, { max: 1 });
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(async () => {
  await sql.end();
  await t.close();
});

const event = (id = "evt_1") =>
  JSON.stringify({
    id,
    object: "event",
    type: "invoice.paid",
    account: "acct_123",
    livemode: false,
    created: 1_791_900_000,
    api_version: "2026-09-30.endive",
    data: { object: { id: "in_1", object: "invoice", amount_paid: 4900 } },
  });

async function deliver(payload: string, secret = WEBHOOK_SECRET) {
  const signature =
    await t.deps.stripe.client.webhooks.generateTestHeaderStringAsync({
      payload,
      secret,
    });
  return t.app.request("/v1/webhooks/stripe", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Stripe-Signature": signature,
    },
    body: payload,
  });
}

const queuedJobs = (): Promise<{ data: { eventId: string } }[]> =>
  sql<{ data: { eventId: string } }[]>`
    select data from queue_jobs where name = ${jobs.stripeEvent.name}`;

describe("stripe webhook", () => {
  it("rejects a request without a signature", async () => {
    const res = await t.app.request("/v1/webhooks/stripe", {
      method: "POST",
      body: event(),
    });
    expect(res.status).toBe(400);
  });

  it("rejects a payload signed with another secret", async () => {
    const res = await deliver(event(), "whsec_someone_else");
    expect(res.status).toBe(400);
    expect(await t.deps.db.select().from(providerEvents)).toEqual([]);
  });

  it("stores the event exactly as sent and queues it, together", async () => {
    const res = await deliver(event());

    expect(res.status).toBe(200);
    const [stored] = await t.deps.db.select().from(providerEvents);
    expect(stored).toMatchObject({
      provider: "stripe",
      providerEventId: "evt_1",
      providerAccountId: "acct_123",
      livemode: false,
      type: "invoice.paid",
      processedAt: null,
    });
    expect(stored?.payload).toMatchObject({
      data: { object: { amount_paid: 4900 } },
    });
    expect(await queuedJobs()).toEqual([{ data: { eventId: stored?.id } }]);
  });

  it("turns Stripe's redeliveries into no-ops", async () => {
    await deliver(event());
    const again = await deliver(event());

    expect(again.status).toBe(200);
    expect(await t.deps.db.select().from(providerEvents)).toHaveLength(1);
    expect(await queuedJobs()).toHaveLength(1);
  });

  it("keeps distinct events apart", async () => {
    await deliver(event("evt_1"));
    await deliver(event("evt_2"));

    expect(await t.deps.db.select().from(providerEvents)).toHaveLength(2);
    expect(await queuedJobs()).toHaveLength(2);
  });
});
