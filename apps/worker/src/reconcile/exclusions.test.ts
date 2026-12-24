import { signupEmailHash } from "@dop/core";
import {
  affiliateCommissionRules,
  affiliates,
  commissionColumns,
  commissionExclusions,
  createDb,
  programs,
  providerEvents,
  referrals,
  signups,
  stripeConnections,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { createJobQueue } from "@dop/queue";
import { fakeStripe, stripeList } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import { allCommissions, deliver, hashIp } from "../test/commission-harness.ts";
import { addBea, seedProgram, storeEvent } from "../test/fixtures.ts";
import {
  chargebeeCharge,
  invoice,
  renewal,
  subscriptionCheckout,
} from "../test/stripe-objects.ts";
import { reconcileConnection } from "./reconcile.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url);
beforeEach(() => resetDatabase(url));
afterAll(() => close());

async function referred(once = false) {
  const seed = await seedProgram(db, {
    program: { commissionDuration: once ? "once" : "lifetime" },
  });
  await deliver(
    db,
    "checkout.session.completed",
    subscriptionCheckout(seed.click.id),
  );
  return seed;
}

async function repair(
  invoices: unknown[],
  charges: unknown[] = [],
  links: unknown[] = [],
) {
  const [connection] = await db.select().from(stripeConnections);
  if (!connection) throw new Error("Missing connection");
  const data: Record<string, unknown[]> = {
    "/v1/invoices": invoices,
    "/v1/charges": charges,
    "/v1/invoice_payments": links,
  };
  const stripe = fakeStripe(({ path }) => ({
    status: 200,
    body: stripeList(data[path] ?? []),
  }))("rk_test_x");
  return reconcileConnection(
    {
      db,
      boss: createJobQueue(db),
      logger: createLogger("worker", "silent"),
      hashIp,
      stripeFor: async () => stripe,
    },
    connection.id,
  );
}

it.each(["event", "repair"])(
  "preserves a once exclusion made by %s after switching to lifetime",
  async (source) => {
    const { program } = await referred(true);
    const second = renewal("in_2", 1);
    await deliver(db, "invoice.paid", invoice());
    if (source === "event") await deliver(db, "invoice.paid", second);
    else expect((await repair([second]))?.status).toBe("matched");
    await db
      .update(programs)
      .set({ commissionDuration: "lifetime", commissionBasisPoints: 4000 })
      .where(eq(programs.id, program.id));
    expect((await repair([second, invoice()]))?.status).toBe("matched");
    await deliver(db, "invoice.paid", second);
    expect(
      (await repair([second, invoice(), renewal("in_3", 2)]))?.fixed,
    ).toEqual({ commissions: 1 });
    expect(await allCommissions(db)).toMatchObject([
      { stripeInvoiceId: "in_1", amount: 980n },
      { stripeInvoiceId: "in_3", amount: 1960n },
    ]);
  },
);

it("keeps invoices and standalone charges skipped during suspension excluded after approval", async () => {
  const { affiliate } = await referred();
  await deliver(db, "invoice.paid", invoice());
  await db
    .update(affiliates)
    .set({ status: "suspended" })
    .where(eq(affiliates.id, affiliate.id));
  const second = renewal("in_2", 1);
  await deliver(db, "invoice.paid", second);
  expect((await repair([second], [chargebeeCharge()]))?.status).toBe("matched");
  await db
    .update(affiliates)
    .set({ status: "approved" })
    .where(eq(affiliates.id, affiliate.id));
  expect((await repair([second], [chargebeeCharge()]))?.fixed).toEqual({});
  expect(await allCommissions(db)).toHaveLength(1);
});

it("recovers an invoice processed before the referral existed", async () => {
  const { workspaceId, affiliate, program } = await seedProgram(db);
  await deliver(db, "invoice.paid", invoice());
  await db.insert(referrals).values({
    workspaceId,
    affiliateId: affiliate.id,
    programId: program.id,
    livemode: false,
    stripeCustomerId: "cus_1",
    source: "customer_metadata",
  });
  expect((await repair([invoice()]))?.fixed).toEqual({ commissions: 1 });
});

it("defers payments during activation without settling them", async () => {
  const { workspaceId } = await referred();
  await db
    .update(referrals)
    .set({ importedActivationReady: false, importedCutoverAt: new Date(0) })
    .where(eq(referrals.workspaceId, workspaceId));
  await deliver(db, "invoice.paid", invoice());
  expect((await repair([invoice()], [chargebeeCharge()]))?.fixed).toEqual({});
  await db
    .update(referrals)
    .set({ importedActivationReady: true })
    .where(eq(referrals.workspaceId, workspaceId));
  expect((await repair([invoice()], [chargebeeCharge()]))?.fixed).toEqual({
    commissions: 2,
  });
});

it.each(["invoice", "charge"])(
  "does not revalidate an excluded %s against new initial rate requirements",
  async (kind) => {
    const { affiliate, program } = await referred();
    await db
      .update(affiliates)
      .set({ status: "suspended" })
      .where(eq(affiliates.id, affiliate.id));
    const invoices = kind === "invoice" ? [invoice()] : [];
    const charges =
      kind === "charge"
        ? [chargebeeCharge({ paid: true, livemode: false })]
        : [];
    const links =
      kind === "invoice"
        ? [{ invoice: "in_1", payment: { type: "payment_record" } }]
        : [];
    expect((await repair(invoices, charges, links))?.status).toBe("matched");
    await db
      .update(affiliates)
      .set({ status: "approved" })
      .where(eq(affiliates.id, affiliate.id));
    await db
      .update(programs)
      .set({ commissionInitialBasisPoints: 5000, commissionInitialPayments: 2 })
      .where(eq(programs.id, program.id));
    expect(await repair(invoices, charges, links)).toMatchObject({
      status: "matched",
      fixed: {},
    });
    if (kind === "invoice") await deliver(db, "invoice.paid", invoice());
    expect(await allCommissions(db)).toHaveLength(0);
  },
);

it.each(["webhook", "repair"])(
  "defers an imported invoice seen first by %s until the custom duration has history",
  async (first) => {
    const { workspaceId, affiliate, program } = await seedProgram(db, {
      program: { commissionDuration: "lifetime" },
    });
    await db.insert(referrals).values({
      workspaceId,
      programId: program.id,
      affiliateId: affiliate.id,
      livemode: false,
      stripeCustomerId: "cus_1",
      source: "import",
      importedCutoverAt: new Date("2026-01-01T00:00:00Z"),
      importedActivationReady: true,
      importedHistoryKnown: false,
    });
    await db.insert(affiliateCommissionRules).values({
      workspaceId,
      affiliateId: affiliate.id,
      ...commissionColumns({
        reward: { type: "percentage", basisPoints: 2500 },
        duration: { type: "months", months: 12 },
      }),
    });
    const payment = invoice({ total_excluding_tax: 4120 });
    const webhook = () => deliver(db, "invoice.paid", payment);
    if (first === "webhook") await webhook();
    expect((await repair([payment]))?.fixed).toEqual({});
    if (first === "repair") await webhook();
    expect(await allCommissions(db)).toEqual([]);
    expect(await db.select().from(commissionExclusions)).toEqual([]);
    await db
      .update(referrals)
      .set({
        importedHistoryKnown: true,
        importedCommissioned: 1,
        importedFirstPaidAt: new Date("2025-12-01T00:00:00Z"),
      })
      .where(eq(referrals.workspaceId, workspaceId));
    if (first === "repair") await webhook();
    await repair([payment]);
    await webhook();
    expect(await allCommissions(db)).toMatchObject([
      { amount: 1030n, stripeInvoiceId: "in_1" },
    ]);
    await db
      .delete(affiliateCommissionRules)
      .where(eq(affiliateCommissionRules.affiliateId, affiliate.id));
    expect((await repair([payment]))?.fixed).toEqual({});
    expect(await allCommissions(db)).toMatchObject([{ amount: 1030n }]);
  },
);

it.each(["before", "after"])(
  "keeps a legacy signup purchase when repair runs %s a later Checkout",
  async (order) => {
    const seed = await seedProgram(db, { clickedDaysAgo: 1 });
    await addBea(db, seed);
    const { workspaceId, click, affiliate } = seed;
    const now = Math.floor(Date.now() / 1000);
    const email = "buyer@example.com";
    await db.insert(signups).values({
      workspaceId,
      clickId: click.id,
      emailHash: signupEmailHash(workspaceId, email),
      createdAt: new Date((now - 60) * 1000),
    });
    await deliver(db, "customer.created", {
      id: "cus_1",
      created: now - 20,
      email,
      metadata: {},
    });
    // Before commission exclusions were stored, a processed event
    // could be the only record that a paid invoice was considered.
    const payment = invoice({
      id: "in_old",
      customer_email: null,
      created: now - 10,
      status_transitions: { paid_at: now - 10 },
    });
    const row = await storeEvent(db, { type: "invoice.paid", object: payment });
    await db
      .update(providerEvents)
      .set({ workspaceId, processedAt: new Date() })
      .where(eq(providerEvents.id, row.id));
    if (order === "before")
      expect((await repair([payment]))?.fixed).toEqual({});
    await deliver(db, "checkout.session.completed", {
      ...subscriptionCheckout("bea"),
      mode: "payment",
      invoice: null,
      payment_intent: "pi_new",
      created: now,
    });
    if (order === "after") expect((await repair([payment]))?.fixed).toEqual({});
    expect(await allCommissions(db)).toMatchObject([
      {
        affiliateId: affiliate.id,
        stripePaymentIntentId: "pi_new",
        amount: 1176n,
      },
    ]);
  },
);
