import {
  createDb,
  ledgerBalances,
  referrals,
  stripeConnections,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { createJobQueue } from "@dop/queue";
import { fakeStripe, stripeList } from "@dop/stripe/testing";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import { reconcileConnection } from "../reconcile/reconcile.ts";
import {
  allCommissions,
  deliver,
  hashIp,
  netOf,
} from "../test/commission-harness.ts";
import { addBea, seedProgram } from "../test/fixtures.ts";
import { seedPromotionProgram } from "../test/promotion-code-harness.ts";
import {
  deliverProvider,
  paddleTransaction,
  polarOrder,
  seedProviderProgram,
} from "../test/provider-harness.ts";
import {
  invoice,
  refund,
  subscriptionCheckout,
} from "../test/stripe-objects.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
beforeEach(() => resetDatabase(url));
afterAll(close);
const at = 1790000000;
const day = 86400;
const lifetime = { program: { commissionDuration: "lifetime" } } as const;
function checkout(code: string, created: number) {
  return deliver(db, "checkout.session.completed", {
    ...subscriptionCheckout(code),
    id: `cs_${code}`,
    mode: "payment",
    invoice: null,
    payment_intent: `pi_${code}`,
    created,
  });
}

async function balance(workspaceId: string, affiliateId: string) {
  const rows = await ledgerBalances(db, {
    workspaceId,
    livemode: false,
    affiliateIds: [affiliateId],
    now: new Date((at + 90 * day) * 1000),
  });
  return rows[0]?.due ?? 0n;
}

it.each(["chronological", "reversed"])(
  "keeps the first buyer's affiliate through refunds and renewals in %s order",
  async (order) => {
    const seeded = await seedProgram(db, lifetime);
    const { workspaceId, affiliate } = seeded;
    const bea = await addBea(db, seeded);
    if (order === "chronological") await checkout("ada", at);
    await checkout("bea", at + 30);
    await deliver(
      db,
      "refund.created",
      refund({ payment_intent: "pi_bea", amount: 2940 }),
    );
    await deliver(
      db,
      "invoice.paid",
      invoice({
        id: "early_renewal",
        status_transitions: { paid_at: at + day },
      }),
    );
    await checkout("ada", at);
    await checkout("ada", at);
    await deliver(
      db,
      "invoice.paid",
      invoice({ id: "next", status_transitions: { paid_at: at + 2 * day } }),
    );
    expect(await db.select().from(referrals)).toMatchObject([
      { affiliateId: affiliate.id, stripePaymentIntentId: "pi_ada" },
    ]);
    expect(await balance(workspaceId, affiliate.id)).toBe(
      1176n + 588n + 980n + 980n,
    );
    expect(await balance(workspaceId, bea.id)).toBe(0n);
    await deliver(
      db,
      "refund.failed",
      refund({ payment_intent: "pi_bea", amount: 2940, status: "failed" }),
    );
    expect(await balance(workspaceId, affiliate.id)).toBe(2n * (1176n + 980n));
    expect(await balance(workspaceId, bea.id)).toBe(0n);
  },
);

it("moves the same promotion's start back to its earlier paid invoice", async () => {
  await seedPromotionProgram(db);
  for (const paid_at of [at + 5 * day, at, at]) {
    await deliver(
      db,
      "invoice.paid",
      invoice({
        id: `in_${paid_at}`,
        created: paid_at,
        discounts: [{ promotion_code: "promo_ada" }],
        status_transitions: { paid_at },
      }),
    );
  }
  expect((await allCommissions(db)).map((row) => row.amount)).toEqual([
    980n,
    980n,
  ]);
});

it.each(["paddle", "polar"] as const)(
  "replays %s sales in payment order for the earliest code",
  async (provider) => {
    const seeded = await seedProviderProgram(db, provider, lifetime);
    await addBea(db, seeded);
    for (const [code, seconds] of [
      ["bea", at + 5 * day],
      ["ada", at],
      ["ada", at],
    ] as const) {
      const paidAt = new Date(seconds * 1000);
      const meta = { dop_referral: code };
      if (provider === "paddle")
        await deliverProvider(db, {
          provider,
          type: "transaction.completed",
          data: paddleTransaction({
            id: `txn_${code}`,
            paidAt,
            custom_data: meta,
          }),
        });
      else
        await deliverProvider(db, {
          provider,
          type: "order.paid",
          data: polarOrder({
            id: `order_${code}`,
            created_at: paidAt.toISOString(),
            metadata: meta,
          }),
        });
    }
    const rows = await allCommissions(db);
    const ada = rows.filter((row) => row.affiliateId === seeded.affiliate.id);
    expect(await Promise.all(ada.map((row) => netOf(db, row.id)))).toEqual(
      provider === "paddle" ? [2000n, 2000n] : [1800n, 1800n],
    );
  },
);

it.each(["manual", "import"] as const)(
  "preserves the %s credit and its boundary",
  async (source) => {
    const seeded = await seedProgram(db, lifetime);
    const bea = await addBea(db, seeded);
    const boundary = new Date((at + day) * 1000);
    await db.insert(referrals).values({
      workspaceId: seeded.workspaceId,
      programId: seeded.program.id,
      affiliateId: bea.id,
      source,
      livemode: false,
      stripeCustomerId: "cus_1",
      referredAt: boundary,
      importedCutoverAt: source === "import" ? boundary : null,
    });
    await checkout("ada", at);
    expect(await allCommissions(db)).toEqual([]);
    expect(await db.select().from(referrals)).toMatchObject([
      { affiliateId: bea.id, source },
    ]);
  },
);

it("carries a renewal and partial refund found only by daily repair to the first affiliate", async () => {
  const seeded = await seedProgram(db, lifetime);
  const bea = await addBea(db, seeded);
  await checkout("bea", at + 30);
  const [connection] = await db.select().from(stripeConnections);
  if (!connection) throw new Error("Missing connection");
  const listings: Record<string, unknown[]> = {
    "/v1/invoices": [
      invoice({ id: "in_missed", status_transitions: { paid_at: at + day } }),
    ],
    "/v1/invoice_payments": [{ invoice: "in_missed" }],
    "/v1/refunds": [refund({ amount: 2940 })],
  };
  const stripe = fakeStripe(({ path }) => ({
    status: 200,
    body: stripeList(listings[path] ?? []),
  }))("rk_test_order");
  const run = await reconcileConnection(
    {
      db,
      hashIp,
      logger: createLogger("worker", "silent"),
      boss: createJobQueue(db),
      stripeFor: async () => stripe,
    },
    connection.id,
  );
  expect(run?.fixed).toEqual({ commissions: 1, refunds: 1 });
  await checkout("ada", at);
  expect(await balance(seeded.workspaceId, bea.id)).toBe(0n);
  expect(await balance(seeded.workspaceId, seeded.affiliate.id)).toBe(
    2352n + 490n,
  );
});

it("pays only the earliest checkout when the winning affiliate earns once", async () => {
  const seeded = await seedProgram(db, {
    program: { commissionDuration: "once" },
  });
  const bea = await addBea(db, seeded);
  await checkout("bea", at + 30);
  await checkout("ada", at);
  await checkout("bea", at + 30);
  expect(await balance(seeded.workspaceId, bea.id)).toBe(0n);
  expect(await balance(seeded.workspaceId, seeded.affiliate.id)).toBe(1176n);
  const [first, later] = await allCommissions(db);
  expect(first?.stripePaymentIntentId).toBe("pi_ada");
  expect(later?.reassignedAt).toBeInstanceOf(Date);
  expect(await netOf(db, later?.id ?? "")).toBe(0n);
});

it("never displaces a paid checkout on invoice creation time alone", async () => {
  const seeded = await seedPromotionProgram(db);
  const bea = await addBea(db, seeded);
  await checkout("bea", at + 30);
  await deliver(
    db,
    "invoice.paid",
    invoice({
      created: at,
      status_transitions: { paid_at: null },
      discounts: [{ promotion_code: "promo_ada" }],
    }),
  );
  expect(await db.select().from(referrals)).toMatchObject([
    { affiliateId: bea.id },
  ]);
  expect(await balance(seeded.workspaceId, bea.id)).toBe(1176n + 980n);
});

it.each(["pending", "settled"])(
  "credits the first paid buyer while an earlier checkout is %s",
  async (state) => {
    const seeded = await seedProgram(db, lifetime);
    const bea = await addBea(db, seeded);
    const waiting = {
      ...subscriptionCheckout("ada"),
      mode: "payment",
      payment_status: "unpaid",
      payment_intent: "pi_wait",
      invoice: null,
      created: at,
    };
    await deliver(db, "checkout.session.completed", waiting);
    await checkout("bea", at + 60);
    if (state === "settled")
      await deliver(db, "checkout.session.async_payment_succeeded", {
        ...waiting,
        payment_status: "paid",
        created: at + day,
      });
    expect(await db.select().from(referrals)).toMatchObject([
      { affiliateId: bea.id },
    ]);
    expect(await balance(seeded.workspaceId, bea.id)).toBe(
      state === "settled" ? 2352n : 1176n,
    );
  },
);

it("keeps the recorded owner when two paid checkouts tie", async () => {
  const seeded = await seedProgram(db, lifetime);
  const bea = await addBea(db, seeded);
  await checkout("bea", at);
  await checkout("ada", at);
  expect(await balance(seeded.workspaceId, bea.id)).toBe(2352n);
});
