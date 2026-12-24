import { createDb, type PaymentProvider, providerConnections } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { providerClients } from "@dop/providers";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import { seedProviderProgram } from "../test/provider-harness.ts";
import { createProviderPayments } from "./payment-history.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 2 });
beforeEach(() => resetDatabase(url));
afterAll(() => close());

const PADDLE_KEY = `pdl_sdbx_apikey_${"a".repeat(26)}_${"B".repeat(22)}_c1D`;

/** Asks for ctm_1's payments, answering each request with `respond`. */
async function ask(
  provider: PaymentProvider,
  respond: (url: URL) => { status: number; body: unknown },
) {
  const { connection } = await seedProviderProgram(db, provider);
  const calls: URL[] = [];
  const load = createProviderPayments({
    db,
    cipher: {
      encrypt: (value) => value,
      decrypt: () => (provider === "paddle" ? PADDLE_KEY : "polar_oat_x"),
    },
    clients: providerClients((input) => {
      const asked = new URL(new Request(input).url);
      calls.push(asked);
      const { status, body } = respond(asked);
      return Promise.resolve(Response.json(body, { status }));
    }),
  });
  return {
    connection,
    calls,
    payments: () => load({ connectionId: connection.id, customerId: "ctm_1" }),
  };
}

it("reads every page of a Paddle customer's completed transactions", async () => {
  const { payments, calls } = await ask("paddle", (asked) => ({
    status: 200,
    body: {
      data: [{ id: asked.searchParams.get("after") ? "txn_2" : "txn_1" }],
      meta: { pagination: { has_more: !asked.searchParams.get("after") } },
    },
  }));
  expect(await payments()).toEqual([{ id: "txn_1" }, { id: "txn_2" }]);
  expect(calls.map((call) => Object.fromEntries(call.searchParams))).toEqual([
    {
      customer_id: "ctm_1",
      status: "completed",
      order_by: "id[ASC]",
      per_page: "30",
    },
    expect.objectContaining({ after: "txn_1" }),
  ]);
});

it("reads every page of a Polar customer's paid orders", async () => {
  const { payments, calls } = await ask("polar", (asked) => ({
    status: 200,
    body: {
      items: [{ id: `order-${asked.searchParams.get("page")}` }],
      pagination: { max_page: 2 },
    },
  }));
  expect(await payments()).toEqual([{ id: "order-1" }, { id: "order-2" }]);
  expect(calls[0]?.pathname).toBe("/v1/orders/");
  expect(calls[0]?.searchParams.get("customer_id")).toBe("ctm_1");
  expect(calls[0]?.searchParams.getAll("status")).toEqual([
    "paid",
    "partially_refunded",
    "refunded",
  ]);
});

it("says what a key is missing when it can't read the history", async () => {
  const { payments } = await ask("paddle", () => ({ status: 403, body: {} }));
  await expect(payments()).rejects.toThrow("transaction.read");
});

it("fails, rather than reading as no payments, once disconnected", async () => {
  const { payments, connection, calls } = await ask("polar", () => ({
    status: 200,
    body: {},
  }));
  await db
    .update(providerConnections)
    .set({
      apiKeyCiphertext: null,
      webhookSecretCiphertext: null,
      webhookId: null,
      revocationReason: "disconnected",
      status: "revoked",
      revokedAt: new Date(),
    })
    .where(eq(providerConnections.id, connection.id));
  await expect(payments()).rejects.toThrow("payment history");
  expect(calls).toEqual([]);
});
