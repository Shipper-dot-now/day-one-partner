import { randomBytes } from "node:crypto";
import { createDb, providerConnections, providerEvents } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { providerClients, saveProviderConnection } from "@dop/providers";
import { createJobQueue } from "@dop/queue";
import { createTokenCipher } from "@dop/stripe";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import { allCommissions, hashIp, netOf } from "../test/commission-harness.ts";
import {
  polarOrder,
  SELLER,
  seedProviderProgram,
} from "../test/provider-harness.ts";
import { syncProviderConnection } from "./sync.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
beforeEach(() => resetDatabase(url));
afterAll(close);
const cipher = createTokenCipher(randomBytes(32).toString("base64"));
const logger = createLogger("worker", "silent");
const boss = createJobQueue(db);

async function setup() {
  const { workspaceId, userId, click } = await seedProviderProgram(db, "polar");
  const save = (apiKey: string) =>
    saveProviderConnection(db, {
      workspaceId,
      userId,
      cipher,
      provider: "polar",
      livemode: false,
      account: { id: SELLER, name: null },
      apiKey,
      webhook: { id: "hook", secret: "test" },
      at: new Date(),
    });
  const connection = await save("polar_oat_first");
  const order = polarOrder({ metadata: { dop_referral: click.id } });
  return { save, connection, order };
}

it("retries an order stored before Polar refused the refund read", async () => {
  const { save, connection, order } = await setup();
  let refused = true;
  const clients = providerClients((input) => {
    const path = new URL(new Request(input).url).pathname;
    if (path === "/v1/refunds/" && refused)
      return Promise.resolve(Response.json({}, { status: 401 }));
    return Promise.resolve(
      Response.json({
        items: path === "/v1/orders/" ? [order] : [],
        pagination: { max_page: 1 },
      }),
    );
  });
  const sync = () =>
    syncProviderConnection(
      { db, logger, cipher, boss, providerClients: clients },
      connection.id,
    );
  expect(await sync()).toBe("revoked");
  const [event] = await db.select().from(providerEvents);
  if (!event) throw new Error("Missing stored order");
  const run = () => processStripeEvent({ db, logger, hashIp }, event.id);
  await expect(run()).rejects.toThrow("Reconnect");
  expect(await db.select().from(providerEvents)).toMatchObject([
    { processedAt: null, workspaceId: connection.workspaceId },
  ]);
  expect(await allCommissions(db)).toEqual([]);
  refused = false;
  await save("polar_oat_second");
  expect(await sync()).toBe("synced");
  expect(await run()).toBe("processed");
  expect(await run()).toBe("already_processed");
  expect(await db.select().from(providerEvents)).toHaveLength(1);
  expect(await allCommissions(db)).toMatchObject([{ amount: 1800n }]);
});

it.each([200, 401])(
  "an old sync response (%i) never advances or revokes the replacement",
  async (status) => {
    const { save, connection } = await setup();
    let replaced = false;
    const clients = providerClients(async () => {
      if (!replaced) {
        replaced = true;
        await save("polar_oat_second");
      }
      return Response.json(
        { items: [], pagination: { max_page: 1 } },
        { status },
      );
    });
    await syncProviderConnection(
      { db, logger, cipher, boss, providerClients: clients },
      connection.id,
    );
    expect(await db.select().from(providerConnections)).toMatchObject([
      { status: "active", syncedAt: null },
    ]);
  },
);

it.each([
  { current: "won", stale: "lost", amount: 2700, net: 1800n },
  { current: "lost", stale: "won", amount: 8100, net: 450n },
])(
  "ignores an old $stale response after the replacement read $current",
  async ({ current, stale, amount, net }) => {
    const { connection, order, save } = await setup();
    const sync = (status: string) => {
      const clients = providerClients(async (input) => {
        const path = new URL(new Request(input).url).pathname;
        const items: object[] = [];
        if (path === "/v1/orders/") items.push(order);
        if (path === "/v1/disputes/") {
          if (status === stale) {
            await save("polar_oat_rotated");
            expect(await sync(current)).toBe("synced");
          }
          items.push({
            id: "dp_order",
            status,
            order_id: order.id,
            currency: "usd",
            amount,
            tax_amount: 0,
            created_at: new Date().toISOString(),
          });
        }
        return Response.json({ items, pagination: { max_page: 1 } });
      });
      return syncProviderConnection(
        { db, logger, cipher, boss, providerClients: clients },
        connection.id,
      );
    };
    expect(await sync(stale)).toBe("skipped");
    const events = await db.select().from(providerEvents);
    for (const event of events)
      await processStripeEvent({ db, logger, hashIp }, event.id);
    const rows = await allCommissions(db);
    expect(rows).toMatchObject([{ amount: 1800n }]);
    expect(await netOf(db, rows[0]?.id ?? "")).toBe(net);
    expect(events).toHaveLength(2);
  },
);
