import { billingMonth, money } from "@dop/core";
import { billingUsage, providerEvents, workspaceBilling } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { jobs } from "@dop/queue";
import { type FakeRequest, fakeStripe } from "@dop/stripe/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BillingJson } from "../billing/json.ts";
import {
  addMember,
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { asUser, parsed } from "../test/programs.ts";

const BILLING_SECRET = "whsec_billing_test";
const requests: FakeRequest[] = [];
const ourStripe = fakeStripe((request) => {
  requests.push(request);
  if (request.path === "/v1/customers")
    return { status: 200, body: { id: "cus_ours", object: "customer" } };
  if (request.path === "/v1/checkout/sessions")
    return {
      status: 200,
      body: {
        id: "cs_1",
        object: "checkout.session",
        url: "https://checkout.stripe.test/cs_1",
      },
    };
  return {
    status: 200,
    body: {
      id: "bps_1",
      object: "billing_portal.session",
      url: "https://billing.stripe.test/bps_1",
    },
  };
})("sk_test_ours");

let on: TestApp;
let off: TestApp;
beforeAll(async () => {
  on = await createTestApp({
    ourStripe,
    billing: {
      config: {
        priceId: "price_plan",
        plan: {
          model: "percentage",
          freeUpTo: money(500_000n, "USD"),
          basisPoints: 150,
        },
        basis: "affiliate_revenue",
      },
      webhookSecret: BILLING_SECRET,
    },
  });
  off = await createTestApp();
});
beforeEach(async () => {
  requests.length = 0;
  await resetDatabase(on.databaseUrl);
});
afterAll(async () => {
  await on.close();
  await off.close();
});

async function workspace(t: TestApp) {
  const owner = await signUp(t.app, `owner-${crypto.randomUUID()}@x.test`);
  const workspaceId = await createWorkspace(
    t.app,
    owner,
    `ws-${crypto.randomUUID()}`,
  );
  const base = `/v1/workspaces/${workspaceId}/billing`;
  return { owner, workspaceId, base };
}

describe("billing status", () => {
  it("is off, and free, on installs without billing", async () => {
    const w = await workspace(off);
    const status = await parsed(
      off.app.request(w.base, asUser(w.owner, "GET")),
      BillingJson,
    );
    expect(status).toMatchObject({ enabled: false, overLimit: false });
    const checkout = await off.app.request(
      `${w.base}/checkout`,
      asUser(w.owner, "POST"),
    );
    expect(checkout.status).toBe(409);
  });

  it("shows this month's usage against the free limit, and the fee so far", async () => {
    const w = await workspace(on);
    await on.deps.db.insert(billingUsage).values({
      workspaceId: w.workspaceId,
      livemode: false,
      month: billingMonth(new Date()),
      basis: "affiliate_revenue",
      amount: 700_000n,
      otherCurrencies: { EUR: "9000" },
      computedAt: new Date(),
    });
    const status = await parsed(
      on.app.request(w.base, asUser(w.owner, "GET")),
      BillingJson,
    );
    expect(status).toMatchObject({
      enabled: true,
      plan: {
        model: "percentage",
        freeUpTo: { amount: "500000", currency: "USD" },
        ratePercent: "1.50",
        basis: "affiliate_revenue",
      },
      usage: {
        amount: { amount: "700000", currency: "USD" },
        otherCurrencies: [{ amount: "9000", currency: "EUR" }],
      },
      overLimit: true,
      estimatedFee: { amount: "3000", currency: "USD" },
      subscription: null,
    });
  });
});

describe("subscribing", () => {
  it("sends the owner to Checkout with one customer, however often they click", async () => {
    const w = await workspace(on);
    const start = () =>
      on.app.request(`${w.base}/checkout`, asUser(w.owner, "POST"));
    expect(await (await start()).json()).toEqual({
      url: "https://checkout.stripe.test/cs_1",
    });
    await start();
    expect(requests.filter((r) => r.path === "/v1/customers")).toHaveLength(1);
    const [row] = await on.deps.db.select().from(workspaceBilling);
    expect(row).toMatchObject({
      workspaceId: w.workspaceId,
      stripeCustomerId: "cus_ours",
    });
  });

  it("is for the owner only", async () => {
    const w = await workspace(on);
    const admin = await addMember(on, {
      workspaceId: w.workspaceId,
      email: `admin-${crypto.randomUUID()}@x.test`,
      role: "admin",
    });
    expect(
      (await on.app.request(`${w.base}/checkout`, asUser(admin, "POST")))
        .status,
    ).toBe(403);
    expect((await on.app.request(w.base, asUser(admin, "GET"))).status).toBe(
      200,
    );
  });

  it("opens the billing portal only once the workspace is our customer", async () => {
    const w = await workspace(on);
    const portal = () =>
      on.app.request(`${w.base}/portal`, asUser(w.owner, "POST"));
    expect((await portal()).status).toBe(409);
    await on.app.request(`${w.base}/checkout`, asUser(w.owner, "POST"));
    expect(await (await portal()).json()).toEqual({
      url: "https://billing.stripe.test/bps_1",
    });
  });
});

describe("the billing webhook", () => {
  async function deliver(
    body: Record<string, unknown>,
    secret = BILLING_SECRET,
  ) {
    const payload = JSON.stringify(body);
    const signature =
      await on.deps.stripe.client.webhooks.generateTestHeaderStringAsync({
        payload,
        secret,
      });
    return on.app.request("/v1/webhooks/billing", {
      method: "POST",
      headers: {
        "Stripe-Signature": signature,
        "Content-Type": "application/json",
      },
      body: payload,
    });
  }
  const event = (overrides: Record<string, unknown> = {}) => ({
    id: `evt_${crypto.randomUUID()}`,
    object: "event",
    type: "customer.subscription.updated",
    livemode: false,
    created: 1_793_000_000,
    data: { object: { id: "sub_1", customer: "cus_ours", status: "active" } },
    ...overrides,
  });

  it("stores our account's events once and queues them", async () => {
    const e = event();
    expect((await deliver(e)).status).toBe(200);
    expect((await deliver(e)).status).toBe(200);
    const stored = await on.deps.db.select().from(providerEvents);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      provider: "stripe_billing",
      type: e.type,
    });
    expect(await on.deps.boss.findJobs(jobs.billingEvent.name)).toHaveLength(1);
  });

  it("refuses bad signatures and connected accounts' events", async () => {
    expect((await deliver(event(), "whsec_wrong")).status).toBe(400);
    expect((await deliver(event({ account: "acct_merchant" }))).status).toBe(
      400,
    );
    expect(await on.deps.db.select().from(providerEvents)).toEqual([]);
  });

  it("isn't there when billing is off", async () => {
    const response = await off.app.request("/v1/webhooks/billing", {
      method: "POST",
    });
    expect(response.status).toBe(404);
  });
});
