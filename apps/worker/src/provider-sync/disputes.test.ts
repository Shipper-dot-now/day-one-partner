import {
  createDb,
  ledgerEntries,
  lockWorkspaceMoney,
  providerEvents,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { createJobQueue } from "@dop/queue";
import { desc, eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import { POLAR_DISPUTE_EVENT } from "../provider-events/polar.ts";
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
  SELLER,
  seedProviderProgram,
} from "../test/provider-harness.ts";
import { recordPolarDispute } from "./disputes.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
const boss = createJobQueue(db);
beforeEach(() => resetDatabase(url));
afterAll(() => close());

async function order() {
  const { workspaceId, click } = await seedProviderProgram(db, "polar");
  await deliverProvider(db, {
    provider: "polar",
    type: "order.paid",
    data: polarOrder({ metadata: { dop_referral: click.id } }),
  });
  const [sale] = await allCommissions(db);
  if (!sale) throw new Error("Missing sale");
  const observe = async (status: string, amount: number) => {
    const added = await db.transaction((tx) =>
      recordPolarDispute(tx, boss, {
        provider: "polar",
        accountId: SELLER,
        workspaceId,
        livemode: false,
        type: POLAR_DISPUTE_EVENT,
        eventId: `dispute:dp_1:${status}`,
        payload: {
          data: {
            id: "dp_1",
            order_id: "order-1",
            amount,
            tax_amount: 0,
            currency: "usd",
            status,
          },
        },
      }),
    );
    if (!added) return null;
    const [row] = await db
      .select()
      .from(providerEvents)
      .where(eq(providerEvents.type, POLAR_DISPUTE_EVENT))
      .orderBy(desc(providerEvents.id))
      .limit(1);
    if (!row) throw new Error("Missing observation");
    return row.id;
  };
  return { sale, observe };
}

async function processObservation(id: string | null) {
  if (!id) throw new Error("Expected an observation");
  expect(
    await processStripeEvent(
      { db, logger: createLogger("worker", "silent"), hashIp },
      id,
    ),
  ).toBe("processed");
}

it.each([0, 2401])(
  "repairs a processed partial loss with %i previously withdrawn",
  async (prior) => {
    const { sale, observe } = await order();
    if (prior) await processObservation(await observe("lost", prior));
    const pending = await observe("lost", 4151);
    if (!pending) throw new Error("Expected loss");
    await db
      .update(providerEvents)
      .set({ processedAt: new Date() })
      .where(eq(providerEvents.id, pending));
    await processObservation(await observe("lost", 4151));
    expect(await netOf(db, sale.id)).toBe(1108n);
    expect(await observe("lost", 4151)).toBeNull();
    await processObservation(await observe("won", 4151));
    expect(await netOf(db, sale.id)).toBe(1800n);
  },
);

it("honors a newer loss as soon as the older win job runs", async () => {
  const { sale, observe } = await order();
  const won = await observe("won", 3023);
  const lost = await observe("lost", 3023);
  await processObservation(won);
  expect(await netOf(db, sale.id)).toBe(1296n);
  await processObservation(lost);
  expect(await ledgerOf(db, sale.id)).toHaveLength(2);
});

it("corrects a legacy Polar win that returned the refunded share exactly once", async () => {
  const { sale, observe } = await order();
  await processObservation(await observe("lost", 10800));
  await deliverProvider(db, {
    provider: "polar",
    type: "refund.updated",
    data: {
      id: "re_1",
      order_id: "order-1",
      amount: 3103,
      tax_amount: 0,
      currency: "usd",
      status: "succeeded",
    },
  });
  const win = await observe("won", 10800);
  if (!win) throw new Error("Missing win");
  await db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, sale.workspaceId);
    await tx.insert(ledgerEntries).values({
      workspaceId: sale.workspaceId,
      affiliateId: sale.affiliateId,
      commissionId: sale.id,
      livemode: false,
      amount: 1800n,
      currency: sale.currency,
      kind: "dispute_reinstated",
      stripeObjectId: "dp_1",
      stripeAmount: -10800n,
      providerEventId: win,
      idempotencyKey: "polar:dispute_reinstated:dp_1",
    });
    await tx
      .update(providerEvents)
      .set({ processedAt: new Date() })
      .where(eq(providerEvents.id, win));
  });
  await processObservation(await observe("won", 10800));
  expect(await netOf(db, sale.id)).toBe(1283n);
  expect(await observe("won", 10800)).toBeNull();
  expect(await ledgerOf(db, sale.id)).toHaveLength(5);
});
