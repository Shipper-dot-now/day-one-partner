import { createDb, providerEvents, stripeConnections } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { createJobQueue } from "@dop/queue";
import { fakeStripe, stripeList } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { reconcileConnection } from "../reconcile/reconcile.ts";
import { processStripeEvent } from "../stripe-events/process.ts";
import { allCommissions, hashIp, netOf } from "../test/commission-harness.ts";
import { seedProgram, storeEvent } from "../test/fixtures.ts";
import { sale } from "../test/initial-rate-fixtures.ts";
import { subscriptionCheckout } from "../test/stripe-objects.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
beforeEach(() => resetDatabase(url));
afterAll(close);
const day = 86400;
// Recent, so Stripe would still list a capture's event.
const at = Math.floor(Date.now() / 1000) - 10 * day;
const normal = sale("B", at + 2 * day);
const deps = { db, hashIp, logger: createLogger("worker", "silent") };
const stripeWith = (charges: unknown[]) =>
  fakeStripe(({ path }) => ({
    status: 200,
    body: stripeList(path === "/v1/charges" ? charges : []),
  }))("rk_test_capture");

function process(id: string, charges: unknown[]) {
  return processStripeEvent(
    { ...deps, stripeFor: async () => stripeWith(charges) },
    id,
  );
}
async function setup() {
  const { click } = await seedProgram(db, {
    program: {
      holdDays: 2,
      commissionDuration: "lifetime",
      commissionInitialBasisPoints: 5000,
      commissionInitialPayments: 1,
    },
  });
  const event = await storeEvent(db, {
    type: "checkout.session.completed",
    object: subscriptionCheckout(click.id),
  });
  await process(event.id, []);
}
async function daily(charges: unknown[]) {
  const [connection] = await db.select().from(stripeConnections);
  if (!connection) throw new Error("Missing connection");
  return reconcileConnection(
    {
      ...deps,
      boss: createJobQueue(db),
      stripeFor: async () => stripeWith(charges),
    },
    connection.id,
  );
}

describe("a capture too old for Stripe to list", () => {
  const old = (id: string, days: number) =>
    sale(id, Math.floor(Date.now() / 1000) - days * day, {
      payment_intent: { id: `pi_${id}`, capture_method: "manual" },
    });

  it("still pays a new sale, at the recurring rate", async () => {
    await setup();
    const history = [old("first", 90), old("second", 45)];
    const b = await storeEvent(db, {
      type: "charge.succeeded",
      object: normal,
    });
    await process(b.id, [normal, ...history]);
    expect(
      (await allCommissions(db)).map((row) => [
        row.stripePaymentIntentId,
        row.amount,
      ]),
    ).toEqual([["pi_B", 1176n]]);
  });

  it("lets the daily check finish and leaves settled rates alone", async () => {
    await setup();
    const first = old("first", 60);
    const second = old("second", 58);
    // The second sale was captured first, which only stored events show.
    for (const [object, days] of [
      [second, 57],
      [first, 55],
    ] as const) {
      const event = await storeEvent(db, {
        type: "charge.captured",
        object,
        created: Math.floor(Date.now() / 1000) - days * day,
      });
      await process(event.id, [first, second]);
    }
    const net = async () =>
      Promise.all((await allCommissions(db)).map((row) => netOf(db, row.id)));
    const before = await net();
    expect(before).toEqual([2940n, 1176n]);
    // Stored events are kept for a while, not forever.
    await db
      .update(providerEvents)
      .set({ payload: {} })
      .where(eq(providerEvents.livemode, false));
    expect((await daily([first, second]))?.status).toBe("matched");
    expect(await net()).toEqual(before);
  });
});
