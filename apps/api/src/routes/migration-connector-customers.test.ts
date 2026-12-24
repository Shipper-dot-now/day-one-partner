import { affiliates, importedCustomers, referrals } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  connectorContext,
  driveConnector,
  rewardfulSource,
  status,
} from "../test/connector-source.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());
async function prepareSwitch(
  ctx: Awaited<ReturnType<typeof connectorContext>>,
) {
  const terms = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/terms`,
    asUser(ctx.cookie, "POST", {
      sourceProgramId: "campaign1",
      attribution: "first_click",
      confirmMatchingTerms: true,
    }),
  );
  expect(terms.status).toBe(200);
  await driveConnector(t, ctx.id, rewardfulSource());
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
      confirmSourceStopped: true,
    }),
  );
  expect(response.status).toBe(202);
}
it("verifies source Stripe identity and queues customer catch-up with original commission history", async () => {
  const ctx = await connectorContext(t);
  const source = rewardfulSource({
    customer: true,
    stripeCustomerId: "cus_existing",
  });
  await driveConnector(t, ctx.id, source);
  await prepareSwitch(ctx);
  const verified: string[] = [];
  await driveConnector(t, ctx.id, source, {
    stopBeforeFinish: true,
    verifyStripeCustomer: (_connectionId, id) => {
      verified.push(id);
      return Promise.resolve({ id, livemode: false, deleted: false });
    },
  });
  expect(verified).toEqual(["cus_existing"]);
  const [customer] = await t.deps.db.select().from(importedCustomers);
  expect(customer).toMatchObject({
    stripeCustomerId: "cus_existing",
    historyKnown: true,
    commissionedPayments: 1,
    activationStatus: "queued",
    termsConfirmed: true,
  });
  const [referral] = await t.deps.db.select().from(referrals);
  expect(referral).toMatchObject({
    stripeCustomerId: "cus_existing",
    importedCommissioned: 1,
    importedActivationReady: false,
  });
  // A queued customer remains in catch-up until existing invoice/refund processing finishes.
  expect(customer?.activationStatus).not.toBe("active");
});
it("matches a customer without a Stripe ID to the only Stripe customer with its email", async () => {
  const ctx = await connectorContext(t);
  const source = rewardfulSource({ customer: true });
  await driveConnector(t, ctx.id, source);
  await prepareSwitch(ctx);
  const searched: string[] = [];
  await driveConnector(t, ctx.id, source, {
    stopBeforeFinish: true,
    findStripeCustomerByEmail: (_connectionId, email) => {
      searched.push(email);
      return Promise.resolve({ status: "found", id: "cus_byEmail" });
    },
    verifyStripeCustomer: (_connectionId, id) =>
      Promise.resolve({ id, livemode: false, deleted: false }),
  });
  expect(searched).toEqual(["customer@example.test"]);
  const [customer] = await t.deps.db.select().from(importedCustomers);
  expect(customer).toMatchObject({
    stripeCustomerId: "cus_byEmail",
    activationStatus: "queued",
  });
  expect(customer?.billingEvidence).toContain(
    "only Stripe customer with the source customer's email",
  );
});
it("keeps a customer in review when several Stripe customers share its email", async () => {
  const ctx = await connectorContext(t);
  const source = rewardfulSource({ customer: true, paid: true });
  await driveConnector(t, ctx.id, source);
  await prepareSwitch(ctx);
  await driveConnector(t, ctx.id, source, {
    findStripeCustomerByEmail: () => Promise.resolve({ status: "several" }),
  });
  const [customer] = await t.deps.db.select().from(importedCustomers);
  expect(customer?.stripeCustomerId).toBeNull();
  expect(await t.deps.db.select().from(referrals)).toEqual([]);
  expect((await status(t, ctx)).issues.map((i) => i.message)).toEqual(
    expect.arrayContaining([
      expect.stringContaining("several Stripe customers have this email"),
    ]),
  );
});
it("keeps a sign-up who never paid without asking for review", async () => {
  const ctx = await connectorContext(t);
  const source = rewardfulSource({ customer: true });
  await driveConnector(t, ctx.id, source);
  await prepareSwitch(ctx);
  await driveConnector(t, ctx.id, source);
  const [customer] = await t.deps.db.select().from(importedCustomers);
  expect(customer).toMatchObject({
    awaitingFirstPayment: true,
    activationStatus: "inactive",
  });
  const result = await status(t, ctx);
  expect(result.counts).toMatchObject({
    pendingReviewCustomers: 0,
    awaitingPaymentCustomers: 1,
  });
  expect(result.issues.map((i) => i.message).join(" ")).not.toContain(
    "Stripe customer",
  );
});
it("keeps wrong-mode Stripe customers preserved and inactive", async () => {
  const ctx = await connectorContext(t);
  const source = rewardfulSource({
    customer: true,
    paid: true,
    stripeCustomerId: "cus_wrongMode",
  });
  await driveConnector(t, ctx.id, source);
  await prepareSwitch(ctx);
  await driveConnector(t, ctx.id, source, {
    verifyStripeCustomer: (_connectionId, id) =>
      Promise.resolve({ id, livemode: true, deleted: false }),
  });
  expect(await t.deps.db.select().from(importedCustomers)).toHaveLength(1);
  expect(await t.deps.db.select().from(referrals)).toEqual([]);
  expect((await status(t, ctx)).issues.map((i) => i.message)).toEqual(
    expect.arrayContaining([
      expect.stringContaining("Stripe account and mode"),
    ]),
  );
});
it("imports more than 500 promoters across source pages without a total-record cap", async () => {
  const ctx = await connectorContext(t);
  const base = rewardfulSource();
  const source: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (!url.pathname.endsWith("/affiliates")) return await base(input, init);
    const page = Number(url.searchParams.get("page") ?? "1");
    const start = (page - 1) * 100;
    const count = Math.max(0, Math.min(100, 601 - start));
    return Response.json({
      data: Array.from({ length: count }, (_, n) => ({
        id: `p${start + n}`,
        email: `p${start + n}@source.example`,
        state: "active",
        campaign: { id: "campaign1" },
        links: [],
      })),
      pagination: { next_page: start + count < 601 ? page + 1 : null },
    });
  };
  await driveConnector(t, ctx.id, source);
  expect((await status(t, ctx)).counts.promoters).toBe(601);
  await prepareSwitch(ctx);
  await driveConnector(t, ctx.id, source);
  expect(await t.deps.db.select().from(affiliates)).toHaveLength(601);
}, 30000);

it.each(["wrong mode", "duplicate email"])(
  "keeps a signup with a %s billing conflict out of late matching",
  async (kind) => {
    const ctx = await connectorContext(t);
    const source = rewardfulSource({
      customer: true,
      ...(kind === "wrong mode" && { stripeCustomerId: "cus_wrongMode" }),
    });
    await driveConnector(t, ctx.id, source);
    await prepareSwitch(ctx);
    await driveConnector(t, ctx.id, source, {
      findStripeCustomerByEmail: async () => ({ status: "several" }),
      verifyStripeCustomer: async (_id, id) => ({
        id,
        livemode: true,
        deleted: false,
      }),
    });
    const result = await status(t, ctx);
    expect(result).toMatchObject({
      status: "attention",
      counts: { pendingReviewCustomers: 1, awaitingPaymentCustomers: 0 },
    });
    expect(result.issues.map((i) => i.message).join(" ")).toContain(
      kind === "wrong mode"
        ? "Stripe account and mode"
        : "several Stripe customers",
    );
    expect(await t.deps.db.select().from(referrals)).toEqual([]);
  },
);
