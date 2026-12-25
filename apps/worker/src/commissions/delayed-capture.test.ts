import {
  createDb,
  ledgerBalances,
  providerEvents,
  stripeConnections,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { createJobQueue } from "@dop/queue";
import { fakeStripe, stripeList } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import { reconcileConnection } from "../reconcile/reconcile.ts";
import { processStripeEvent } from "../stripe-events/process.ts";
import {
  allCommissions,
  deliver,
  hashIp,
  netOf,
} from "../test/commission-harness.ts";
import { seedProgram, storeEvent } from "../test/fixtures.ts";
import { sale, seedDuplicateIntro } from "../test/initial-rate-fixtures.ts";
import { refund, subscriptionCheckout } from "../test/stripe-objects.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
beforeEach(() => resetDatabase(url));
afterAll(close);
const day = 86400;
// Recent, so Stripe would still list a capture's event.
const at = Math.floor(Date.now() / 1000) - 10 * day;
const normal = sale("B", at + 2 * day);
const manual = sale("A", at, {
  payment_intent: { id: "pi_A", capture_method: "manual" },
});
const auth = { ...manual, captured: false, amount_captured: 0 };
const captured = at + 4 * day;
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
async function setup(initial = false, authorization = true) {
  const seeded = await seedProgram(db, {
    program: {
      holdDays: 2,
      commissionDuration: "lifetime",
      ...(initial && {
        commissionInitialBasisPoints: 5000,
        commissionInitialPayments: 1,
      }),
    },
  });
  const event = await storeEvent(db, {
    type: "checkout.session.completed",
    object: subscriptionCheckout(seeded.click.id),
  });
  await process(event.id, []);
  if (authorization) await deliver(db, "charge.succeeded", auth);
  return seeded;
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

it.each(["event", "repair"])(
  "starts the entire hold at capture through %s",
  async (path) => {
    const { workspaceId } = await setup();
    const event = await storeEvent(db, {
      type: "charge.captured",
      object: manual,
      created: captured,
    });
    if (path === "event") await process(event.id, [manual]);
    else expect((await daily([manual]))?.status).toBe("fixed");
    await process(event.id, [manual]);
    expect(await allCommissions(db)).toMatchObject([
      {
        paidAt: new Date(captured * 1000),
        dueAt: new Date((captured + 2 * day) * 1000),
      },
    ]);
    expect(
      await ledgerBalances(db, {
        workspaceId,
        livemode: false,
        now: new Date((captured + 60) * 1000),
      }),
    ).toMatchObject([{ pending: 1176n, due: 0n }]);
  },
);

it.each(["before", "after", "reversed"])(
  "pays the introductory rate once when B is processed %s capture",
  async (order) => {
    await setup(true);
    const b = await storeEvent(db, {
      type: "charge.succeeded",
      object: normal,
    });
    if (order === "before") await process(b.id, [normal, auth]);
    const a = await storeEvent(db, {
      type: "charge.captured",
      object: manual,
      created: captured,
    });
    if (order === "after") await process(b.id, [normal, manual]);
    await process(a.id, [normal, manual]);
    if (order === "reversed") await process(b.id, [normal, manual]);
    expect(await process(a.id, [normal, manual])).toBe("already_processed");
    expect((await daily([normal, manual]))?.status).toBe("matched");
    const rows = await allCommissions(db);
    expect(rows.map((r) => r.stripePaymentIntentId)).toEqual(["pi_B", "pi_A"]);
    expect(await Promise.all(rows.map((r) => netOf(db, r.id)))).toEqual([
      2940n,
      1176n,
    ]);
  },
);

it("corrects a displaced introductory rate once including a partial refund", async () => {
  await setup(true);
  const b = await storeEvent(db, { type: "charge.succeeded", object: normal });
  await process(b.id, [normal, auth]);
  await deliver(
    db,
    "refund.created",
    refund({ amount: 2940, payment_intent: "pi_B" }),
  );
  const capture = {
    type: "charge.captured",
    object: manual,
    created: at + day,
  };
  await process((await storeEvent(db, capture)).id, [normal, manual]);
  await process((await storeEvent(db, capture)).id, [normal, manual]);
  const rows = await allCommissions(db);
  expect(await Promise.all(rows.map((r) => netOf(db, r.id)))).toEqual([
    2940n,
    588n,
  ]);
  await deliver(
    db,
    "refund.failed",
    refund({ amount: 2940, payment_intent: "pi_B", status: "failed" }),
  );
  expect(await netOf(db, rows[1]?.id ?? "")).toBe(1176n);
});

it("retries an uncertain order instead of guessing the manual capture date", async () => {
  await setup(true);
  const b = await storeEvent(db, { type: "charge.succeeded", object: normal });
  await expect(process(b.id, [normal, manual])).rejects.toThrow(
    "Cannot verify",
  );
  expect(await allCommissions(db)).toEqual([]);
  const a = await storeEvent(db, {
    type: "charge.captured",
    object: manual,
    created: captured,
  });
  await process(a.id, [normal, manual]);
  await process(b.id, [normal, manual]);
  expect((await allCommissions(db)).map((row) => row.amount)).toEqual([
    2940n,
    1176n,
  ]);
});

it("ignores live capture evidence when repairing a test payment", async () => {
  await setup();
  const live = await storeEvent(db, {
    type: "charge.captured",
    object: { ...manual, livemode: true },
    created: at + day,
  });
  await db
    .update(providerEvents)
    .set({ livemode: true })
    .where(eq(providerEvents.id, live.id));
  await storeEvent(db, {
    type: "charge.captured",
    object: manual,
    created: captured,
  });
  expect((await daily([manual]))?.status).toBe("fixed");
  expect(await allCommissions(db)).toMatchObject([
    { livemode: false, paidAt: new Date(captured * 1000) },
  ]);
});

it("uses the charge date for immediate capture even if the notification was created later", async () => {
  await setup();
  await storeEvent(db, {
    type: "charge.succeeded",
    object: normal,
    created: normal.created + 60,
  });
  expect((await daily([normal]))?.status).toBe("fixed");
  expect(await allCommissions(db)).toMatchObject([
    { paidAt: new Date(normal.created * 1000) },
  ]);
});

it.each(["earlier", "later"])(
  "repairs duplicate settled introductory awards when the manual payment was %s",
  async (order) => {
    await setup(true);
    const partial = { ...manual, amount_captured: 2135 };
    const b = { type: "charge.succeeded", object: normal };
    const paidAt = order === "earlier" ? at + day : captured;
    await storeEvent(db, {
      type: "charge.captured",
      object: partial,
      created: paidAt,
    });
    await process((await storeEvent(db, b)).id, [normal]);
    await seedDuplicateIntro(db, {
      id: "A",
      intent: "pi_A",
      paidAt,
      paid: 2135n,
      base: 2135n,
      amount: 1068n,
    });
    await deliver(
      db,
      "refund.created",
      refund({ id: "re_partial", payment_intent: "pi_A", amount: 1100 }),
    );
    expect((await allCommissions(db)).map((row) => row.amount).sort()).toEqual([
      1068n,
      2940n,
    ]);
    expect((await daily([normal, partial]))?.status).toBe("fixed");
    expect((await daily([normal, partial]))?.status).toBe("matched");
    const rows = await allCommissions(db);
    expect(await Promise.all(rows.map((row) => netOf(db, row.id)))).toEqual(
      order === "earlier" ? [518n, 1176n] : [2940n, 207n],
    );
    await deliver(
      db,
      "refund.failed",
      refund({
        id: "re_partial",
        payment_intent: "pi_A",
        amount: 1100,
        status: "failed",
      }),
    );
    expect(await Promise.all(rows.map((row) => netOf(db, row.id)))).toEqual(
      order === "earlier" ? [1068n, 1176n] : [2940n, 427n],
    );
  },
);

it("restores the introductory rate when verified capture moves the other sale later", async () => {
  await setup(true, false);
  const b = await storeEvent(db, { type: "charge.succeeded", object: normal });
  await process(b.id, [normal, sale("A", at)]);
  expect(await allCommissions(db)).toMatchObject([{ amount: 1176n }]);
  const a = await storeEvent(db, {
    type: "charge.captured",
    object: manual,
    created: captured,
  });
  await process(a.id, [normal, manual]);
  await daily([normal, manual]);
  const rows = await allCommissions(db);
  expect(await Promise.all(rows.map((row) => netOf(db, row.id)))).toEqual([
    2940n,
    1176n,
  ]);
  const earlier = sale("previous", at + day);
  const event = await storeEvent(db, {
    type: "charge.succeeded",
    object: earlier,
  });
  await process(event.id, [normal, manual, earlier]);
  expect((await daily([normal, manual, earlier]))?.status).toBe("matched");
  expect(await netOf(db, rows[0]?.id ?? "")).toBe(1176n);
});
