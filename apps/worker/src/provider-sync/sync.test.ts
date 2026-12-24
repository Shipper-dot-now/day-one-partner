import { randomBytes } from "node:crypto";
import {
  createDb,
  type PaymentProvider,
  providerConnections,
  providerEvents,
} from "@dop/db";
import { resetDatabase, seedWorkspace } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { providerClients } from "@dop/providers";
import { createJobQueue } from "@dop/queue";
import { createTokenCipher } from "@dop/stripe";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import {
  allCommissions,
  hashIp,
  ledgerOf,
  netOf,
} from "../test/commission-harness.ts";
import {
  deliverProvider,
  polarOrder,
  seedProviderProgram,
} from "../test/provider-harness.ts";
import { syncProviderConnection } from "./sync.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
const cipher = createTokenCipher(randomBytes(32).toString("base64"));
const NOW = new Date("2026-11-09T12:00:00Z");
const PADDLE_KEY = `pdl_sdbx_apikey_${"a".repeat(26)}_${"B".repeat(22)}_c1D`;

beforeEach(() => resetDatabase(url));
afterAll(() => close());

type Route = (url: URL) => Response;

/** Sync deps whose provider API answers from `route`. */
function depsWith(route: Route) {
  const requests: URL[] = [];
  const fetcher = (input: Parameters<typeof fetch>[0]) => {
    const target = new URL(
      String(input instanceof Request ? input.url : input),
    );
    requests.push(target);
    return Promise.resolve(route(target));
  };
  return {
    requests,
    deps: {
      db,
      boss: createJobQueue(db),
      logger: createLogger("worker", "silent"),
      cipher,
      providerClients: providerClients(fetcher),
    },
  };
}

async function connect(provider: PaymentProvider, apiKey: string) {
  const { workspaceId } = await seedWorkspace(db);
  const [connection] = await db
    .insert(providerConnections)
    .values({
      workspaceId,
      provider,
      accountId: "seller_1",
      livemode: false,
      apiKeyCiphertext: cipher.encrypt(apiKey),
      webhookId: "hook_1",
      webhookSecretCiphertext: cipher.encrypt("secret"),
      syncedThrough: new Date("2026-11-09T11:00:00Z"),
    })
    .returning();
  if (!connection) throw new Error("no connection");
  return connection;
}

const stored = () =>
  db.select().from(providerEvents).orderBy(asc(providerEvents.receivedAt));

const paddleEvent = (id: string) => ({
  event_id: id,
  event_type: "transaction.completed",
  occurred_at: "2026-11-09T11:30:00Z",
  data: { id: `txn_${id}`, customer_id: "ctm_1" },
});

describe("Paddle catch-up", () => {
  it("stores missed events from the stream, once, and moves on", async () => {
    const connection = await connect("paddle", PADDLE_KEY);
    const { deps, requests } = depsWith((target) =>
      Response.json({
        data: target.searchParams.get("after")
          ? [paddleEvent("evt_2")]
          : [paddleEvent("evt_1")],
        meta: {
          pagination: { has_more: !target.searchParams.get("after") },
        },
      }),
    );
    expect(await syncProviderConnection(deps, connection.id, NOW)).toBe(
      "synced",
    );
    expect(await syncProviderConnection(deps, connection.id, NOW)).toBe(
      "synced",
    );

    expect((await stored()).map((e) => e.providerEventId)).toEqual([
      "evt_1",
      "evt_2",
    ]);
    // From a little before the last catch-up ended.
    expect(requests[0]?.searchParams.get("from")).toBe(
      "2026-11-09T10:45:00.000Z",
    );
    const [after] = await db
      .select()
      .from(providerConnections)
      .where(eq(providerConnections.id, connection.id));
    expect(after?.syncedThrough).toEqual(NOW);
  });

  it("ends the connection when Paddle refuses the key", async () => {
    const connection = await connect("paddle", PADDLE_KEY);
    const { deps } = depsWith(() => new Response("{}", { status: 401 }));
    expect(await syncProviderConnection(deps, connection.id, NOW)).toBe(
      "revoked",
    );
    const [after] = await db.select().from(providerConnections);
    expect(after).toMatchObject({
      status: "revoked",
      revocationReason: "key_rejected",
      apiKeyCiphertext: null,
    });
  });
});

describe("Polar catch-up", () => {
  it("stores paid orders, refunds and decided disputes under their webhook ids", async () => {
    const connection = await connect("polar", "polar_oat_test");
    const page = (items: object[]) =>
      Response.json({ items, pagination: { max_page: 1 } });
    const { deps } = depsWith((target) => {
      if (target.pathname === "/v1/orders/")
        return page([{ id: "order-1", created_at: "2026-11-09T11:10:00Z" }]);
      if (target.pathname === "/v1/refunds/")
        return page([
          {
            id: "refund-1",
            status: "succeeded",
            created_at: NOW.toISOString(),
          },
        ]);
      return page([
        {
          id: "dispute-1",
          status: "lost",
          order_id: "order-1",
          amount: 100,
          tax_amount: 0,
          currency: "usd",
          created_at: NOW.toISOString(),
        },
      ]);
    });
    await syncProviderConnection(deps, connection.id, NOW);
    await syncProviderConnection(deps, connection.id, NOW);
    expect(
      (await stored()).map((e) => [e.type, e.providerEventId]).sort(),
    ).toEqual([
      ["dispute.synced", "dispute:dispute-1:lost"],
      ["order.paid", "order.paid:order-1"],
      ["refund.updated", "refund:refund-1:succeeded"],
    ]);
  });
});

async function polarSale() {
  const { connection, click } = await seedProviderProgram(db, "polar");
  await db
    .update(providerConnections)
    .set({
      apiKeyCiphertext: cipher.encrypt("polar_oat_test"),
      webhookSecretCiphertext: cipher.encrypt("secret"),
    })
    .where(eq(providerConnections.id, connection.id));
  await deliverProvider(db, {
    provider: "polar",
    type: "order.paid",
    data: polarOrder({ metadata: { dop_referral: click.id } }),
  });
  const [sale] = await allCommissions(db);
  if (!sale) throw new Error("Missing order");
  const sync = async (status: string) => {
    const { deps } = depsWith((target) =>
      Response.json({
        items:
          target.pathname === "/v1/disputes/"
            ? [
                {
                  id: "dp_1",
                  status,
                  order_id: "order-1",
                  amount: 9000,
                  tax_amount: 1800,
                  currency: "usd",
                  created_at: NOW.toISOString(),
                },
              ]
            : [],
        pagination: { max_page: 1 },
      }),
    );
    expect(await syncProviderConnection(deps, connection.id, NOW)).toBe(
      "synced",
    );
    return (await stored()).filter(
      (e) => e.type === "dispute.synced" && !e.processedAt,
    );
  };
  return { sale, sync };
}

async function processDispute(id: string) {
  expect(
    await processStripeEvent(
      { db, logger: createLogger("worker", "silent"), hashIp },
      id,
    ),
  ).toBe("processed");
}

it.each(["win", "loss"])(
  "settles the latest Polar outcome with the %s job first",
  async (first) => {
    const { sale, sync } = await polarSale();
    await sync("lost");
    const events = await sync("won");
    expect(events).toHaveLength(2);
    if (first === "win") events.reverse();
    for (const event of events) await processDispute(event.id);
    expect(await netOf(db, sale.id)).toBe(1800n);
    expect(await sync("won")).toHaveLength(0);
    const reopened = await sync("lost");
    expect(reopened).toHaveLength(1);
    for (const event of reopened) await processDispute(event.id);
    expect(await netOf(db, sale.id)).toBe(0n);
    for (const event of await sync("won")) await processDispute(event.id);
    expect(await netOf(db, sale.id)).toBe(1800n);
    expect(await sync("won")).toHaveLength(0);
  },
);

it("repairs a previously processed Polar win on repeated sync once", async () => {
  const { sale, sync } = await polarSale();
  for (const event of await sync("lost")) await processDispute(event.id);
  expect(await netOf(db, sale.id)).toBe(0n);
  const [win] = await sync("won");
  if (!win) throw new Error("Missing win");
  // Historical state: both jobs marked processed, only the debit recorded.
  await db
    .update(providerEvents)
    .set({ processedAt: new Date() })
    .where(eq(providerEvents.id, win.id));
  for (const event of await sync("won")) await processDispute(event.id);
  expect(await netOf(db, sale.id)).toBe(1800n);
  expect(await sync("won")).toHaveLength(0);
  expect(await ledgerOf(db, sale.id)).toHaveLength(3);
});

it("keeps a partial refund when a late Polar loss job follows the win", async () => {
  const { sale, sync } = await polarSale();
  await sync("lost");
  const events = await sync("won");
  await deliverProvider(db, {
    provider: "polar",
    type: "refund.updated",
    data: {
      id: "refund-1",
      status: "succeeded",
      order_id: "order-1",
      amount: 4500,
      tax_amount: 900,
      currency: "usd",
    },
  });
  for (const event of events.reverse()) await processDispute(event.id);
  expect(await netOf(db, sale.id)).toBe(900n);
  expect(await sync("won")).toHaveLength(0);
});
