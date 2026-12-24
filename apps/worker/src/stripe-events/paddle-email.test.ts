import { signupEmailHash } from "@dop/core";
import {
  createDb,
  providerConnections,
  providerEvents,
  signups,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { providerClients } from "@dop/providers";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import {
  allCommissions,
  hashIp,
  ledgerOf,
  netOf,
} from "../test/commission-harness.ts";
import {
  deliverProvider,
  paddleAdjustment,
  paddleTransaction,
  SELLER,
  seedProviderProgram,
} from "../test/provider-harness.ts";
import { createPaddleEmail } from "./paddle-email.ts";
import { processStripeEvent } from "./process.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
beforeEach(() => resetDatabase(url));
afterAll(close);
const email = "buyer@example.test";
const key = `pdl_sdbx_apikey_${"a".repeat(26)}_${"B".repeat(22)}_c1D`;

async function payment(status: number, returnedId = "ctm_1") {
  const { workspaceId, click, connection } = await seedProviderProgram(
    db,
    "paddle",
  );
  await db.insert(signups).values({
    workspaceId,
    clickId: click.id,
    emailHash: signupEmailHash(workspaceId, email),
  });
  const data = paddleTransaction();
  const [event] = await db
    .insert(providerEvents)
    .values({
      provider: "paddle",
      workspaceId,
      providerAccountId: SELLER,
      livemode: false,
      providerEventId: "evt_1",
      type: "transaction.completed",
      payload: { data },
    })
    .returning();
  if (!event) throw new Error("Missing event");
  const paddleEmail = createPaddleEmail({
    db,
    cipher: {
      encrypt: (v) => v,
      decrypt: (v) => (v === "replacement" ? key : key.replace("c1D", "bad")),
    },
    clients: providerClients((_, init) => {
      const replaced =
        new Headers(init?.headers).get("authorization") === `Bearer ${key}`;
      return Promise.resolve(
        Response.json(
          {
            data: {
              id: replaced ? "ctm_1" : returnedId,
              email: replaced || returnedId !== "ctm_1" ? email : null,
            },
          },
          { status: replaced ? 200 : status },
        ),
      );
    }),
  });
  const run = () =>
    processStripeEvent(
      {
        db,
        logger: createLogger("worker", "silent"),
        hashIp,
        paddleEmail,
        providerPayments: async () => [data],
      },
      event.id,
    );
  return { connection, run };
}

it.each([401, 403])(
  "retries a refused Paddle customer read (%i) with the replacement key",
  async (status) => {
    const { run, connection } = await payment(status);
    await expect(run()).rejects.toThrow("customer.read");
    expect(await db.select().from(providerEvents)).toMatchObject([
      {
        processedAt: null,
        lastError: expect.stringContaining("customer.read"),
      },
    ]);
    expect(await allCommissions(db)).toEqual([]);
    await db
      .update(providerConnections)
      .set({ apiKeyCiphertext: "replacement" })
      .where(eq(providerConnections.id, connection.id));
    expect(await run()).toBe("processed");
    expect(await run()).toBe("already_processed");
    expect(await allCommissions(db)).toMatchObject([{ amount: 2000n }]);
  },
);

it("finishes a Paddle purchase when a successful read has no email", async () => {
  const { run } = await payment(200);
  expect(await run()).toBe("processed");
  expect(await allCommissions(db)).toEqual([]);
});

it.each([
  { status: 403, customer: "ctm_1", amount: "3000", net: 1500n },
  { status: 200, customer: "ctm_other", amount: "9000", net: 500n },
])(
  "waits for the right customer and counts a $amount refund once",
  async ({ status, customer, amount, net }) => {
    const { run, connection } = await payment(status, customer);
    const adjust = () =>
      deliverProvider(db, {
        provider: "paddle",
        type: "adjustment.updated",
        data: paddleAdjustment({
          totals: { total: amount, currency_code: "EUR" },
        }),
      });
    if (status === 403) await adjust();
    await expect(run()).rejects.toThrow(/customer/);
    expect(await allCommissions(db)).toHaveLength(0);
    if (status === 200) await adjust();
    await db
      .update(providerConnections)
      .set({ apiKeyCiphertext: "replacement" })
      .where(eq(providerConnections.id, connection.id));
    expect(await run()).toBe("processed");
    await adjust();
    expect(await run()).toBe("already_processed");
    const rows = await allCommissions(db);
    expect(rows).toMatchObject([{ amount: 2000n }]);
    const id = rows[0]?.id ?? "";
    expect(await netOf(db, id)).toBe(net);
    expect(await ledgerOf(db, id)).toHaveLength(2);
  },
);
