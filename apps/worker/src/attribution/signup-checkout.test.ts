import { signupEmailHash } from "@dop/core";
import {
  createDb,
  providerEvents,
  referrals,
  signups,
  stripeConnections,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import { processStripeEvent } from "../stripe-events/process.ts";
import {
  allCommissions,
  deliver,
  hashIp,
  netOf,
} from "../test/commission-harness.ts";
import { ACCOUNT, addBea, seedProgram } from "../test/fixtures.ts";
import {
  invoice,
  refund,
  subscriptionCheckout,
} from "../test/stripe-objects.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
beforeEach(() => resetDatabase(url));
afterAll(close);
const email = "buyer@example.com";
const now = Math.floor(Date.now() / 1000);
const customer = { id: "cus_1", email, created: now - 5, metadata: {} };
const checkout = {
  ...subscriptionCheckout("bea"),
  mode: "payment",
  invoice: null,
  payment_intent: "pi_1",
  created: now,
  customer_details: { email },
};

async function signedUp(commissionDuration: "once" | "lifetime" = "lifetime") {
  const seed = await seedProgram(db, {
    clickedDaysAgo: 1,
    program: { commissionDuration },
  });
  const bea = await addBea(db, seed);
  await db.insert(signups).values({
    workspaceId: seed.workspaceId,
    clickId: seed.click.id,
    emailHash: signupEmailHash(seed.workspaceId, email),
    createdAt: new Date((now - 60) * 1000),
  });
  return { ada: seed.affiliate, bea };
}

it.each(["before", "after"])(
  "prefers paid Checkout when a customer email arrives %s it",
  async (order) => {
    const { bea } = await signedUp();
    if (order === "before") await deliver(db, "customer.created", customer);
    await deliver(db, "refund.created", refund({ amount: 1470 }));
    await deliver(db, "checkout.session.completed", checkout);
    await deliver(db, "customer.updated", customer);
    await deliver(db, "checkout.session.completed", checkout);
    expect(await db.select().from(referrals)).toMatchObject([
      { affiliateId: bea.id, source: "checkout" },
    ]);
    const rows = await allCommissions(db);
    expect(rows).toMatchObject([{ affiliateId: bea.id, amount: 1176n }]);
    expect(await netOf(db, rows[0]?.id ?? "")).toBe(882n);
  },
);

it("uses paid metadata after a free invoice and a customer update", async () => {
  const { bea } = await signedUp();
  await deliver(db, "customer.updated", customer);
  await deliver(db, "invoice.paid", invoice({ amount_paid: 0 }));
  await deliver(db, "checkout.session.async_payment_succeeded", {
    ...checkout,
    client_reference_id: "order",
    metadata: { dop_referral: "bea" },
  });
  expect(await allCommissions(db)).toMatchObject([{ affiliateId: bea.id }]);
});

it("keeps an established signup after a refunded first purchase without email", async () => {
  const { ada } = await signedUp();
  await deliver(db, "customer.created", customer);
  await deliver(db, "checkout.session.completed", {
    ...checkout,
    client_reference_id: "unknown",
    customer_details: null,
    payment_intent: "pi_first",
    created: now - 1,
  });
  await deliver(db, "refund.created", refund({ payment_intent: "pi_first" }));
  await deliver(db, "checkout.session.completed", checkout);
  expect(await allCommissions(db)).toMatchObject([
    { affiliateId: ada.id },
    { affiliateId: ada.id },
  ]);
});

it.each(["before", "after"])(
  "honors the explicit subscription Checkout when its signup invoice arrives %s it",
  async (order) => {
    const { bea } = await signedUp();
    const bill = invoice({
      created: now - 1,
      status_transitions: { paid_at: now - 1 },
    });
    if (order === "before") await deliver(db, "invoice.paid", bill);
    await deliver(db, "checkout.session.completed", {
      ...subscriptionCheckout("bea"),
      created: now,
    });
    if (order === "after") await deliver(db, "invoice.paid", bill);
    const rows = await allCommissions(db);
    expect(rows.filter((row) => !row.reassignedAt)).toMatchObject([
      { affiliateId: bea.id, amount: 980n },
    ]);
    for (const row of rows)
      expect(await netOf(db, row.id)).toBe(
        row.affiliateId === bea.id ? 980n : 0n,
      );
  },
);

it("keeps a paid signup subscription while its invoice is in transit", async () => {
  const { ada } = await signedUp();
  await deliver(db, "customer.created", customer);
  await deliver(db, "checkout.session.completed", {
    ...subscriptionCheckout("unknown"),
    created: now - 1,
  });
  await deliver(db, "checkout.session.completed", checkout);
  expect(await allCommissions(db)).toMatchObject([{ affiliateId: ada.id }]);
});

it("keeps live and test purchases separate for the same signup customer", async () => {
  const { ada, bea } = await signedUp();
  await db.insert(stripeConnections).values({
    workspaceId: ada.workspaceId,
    stripeAccountId: ACCOUNT,
    livemode: true,
    method: "restricted_key",
    apiKeyCiphertext: "v1.x.x.x",
  });
  const [live] = await db
    .insert(providerEvents)
    .values({
      provider: "stripe",
      providerAccountId: ACCOUNT,
      providerEventId: "evt_live",
      livemode: true,
      type: "checkout.session.completed",
      payload: {
        created: now - 1,
        data: {
          object: { ...checkout, client_reference_id: null, created: now - 1 },
        },
      },
    })
    .returning();
  if (!live) throw new Error("Missing live checkout");
  const logger = createLogger("worker", "silent");
  expect(await processStripeEvent({ db, hashIp, logger }, live.id)).toBe(
    "processed",
  );
  await deliver(db, "customer.created", customer);
  await deliver(db, "checkout.session.completed", checkout);
  expect(await allCommissions(db)).toMatchObject([
    { affiliateId: ada.id, livemode: true, amount: 1176n },
    { affiliateId: bea.id, livemode: false, amount: 1176n },
  ]);
});

it.each(["renewal", "upgrade"])(
  "uses the first Checkout despite an excluded %s before delivery",
  async (later) => {
    const { ada, bea } = await signedUp("once");
    await deliver(db, "customer.created", customer);
    await deliver(
      db,
      "invoice.paid",
      invoice({
        payment_intent: "pi_1",
        created: now - 2,
        status_transitions: { paid_at: now - 2 },
        amount_paid: 9000,
        total: 9000,
        total_excluding_tax: 7500,
      }),
    );
    await deliver(db, "refund.created", refund({ amount: 2700 }));
    if (later === "upgrade")
      await deliver(db, "checkout.session.completed", {
        ...checkout,
        id: "cs_upgrade",
        payment_intent: "pi_upgrade",
        amount_total: 2350,
        created: now + 300,
        client_reference_id: null,
      });
    else
      await deliver(
        db,
        "invoice.paid",
        invoice({
          id: "in_renewal",
          created: now + 86400,
          status_transitions: { paid_at: now + 86400 },
        }),
      );
    const session = {
      ...subscriptionCheckout("bea"),
      invoice: { id: "in_1" },
      created: now,
      amount_total: 9000,
    };
    await deliver(db, "checkout.session.completed", session);
    await deliver(db, "checkout.session.completed", session);
    const rows = await allCommissions(db);
    const old = rows.find((row) => row.affiliateId === ada.id);
    const replacement = rows.find((row) => row.affiliateId === bea.id);
    expect(rows).toHaveLength(2);
    expect(await netOf(db, old?.id ?? "")).toBe(0n);
    expect(replacement).toMatchObject({
      stripeInvoiceId: "in_1",
      amount: 1500n,
    });
    expect(await netOf(db, replacement?.id ?? "")).toBe(1050n);
  },
);

it.each(["chronological", "reversed"])(
  "uses the first eligible Checkout after an unmatched invoice in %s order",
  async (order) => {
    const { ada, bea } = await signedUp();
    await deliver(
      db,
      "invoice.paid",
      invoice({
        customer_email: null,
        created: now - 30,
        status_transitions: { paid_at: now - 30 },
      }),
    );
    expect(await allCommissions(db)).toHaveLength(0);
    const last = {
      ...checkout,
      id: "cs_last",
      payment_intent: "pi_last",
      created: now + 30,
      client_reference_id: null,
      amount_total: 3650,
    };
    for (const payment of order === "chronological"
      ? [checkout, last]
      : [last, checkout])
      await deliver(db, "checkout.session.completed", payment);
    const rows = await allCommissions(db);
    expect(
      rows.filter((row) => row.affiliateId === bea.id).map((row) => row.amount),
    ).toEqual([980n, 1176n, 730n]);
    const old = rows.filter((row) => row.affiliateId === ada.id);
    expect(old).toHaveLength(order === "chronological" ? 0 : 2);
    for (const row of old) expect(await netOf(db, row.id)).toBe(0n);
  },
);

it("keeps a signup established by a positive invoice that rounded to zero commission", async () => {
  const { ada } = await signedUp();
  await deliver(db, "customer.created", customer);
  await deliver(
    db,
    "invoice.paid",
    invoice({
      amount_paid: 2,
      total: 2,
      total_excluding_tax: 2,
      created: now - 1,
      status_transitions: { paid_at: now - 1 },
    }),
  );
  expect(await allCommissions(db)).toHaveLength(0);
  await deliver(db, "checkout.session.completed", checkout);
  expect(await allCommissions(db)).toMatchObject([
    { affiliateId: ada.id, amount: 1176n },
  ]);
});
