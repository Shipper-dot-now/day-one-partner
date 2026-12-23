import { money } from "@dop/core";
import { billingCharges, earlierWorkspaces, workspaceBilling } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { fakeStripe } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BillingJson } from "../billing/json.ts";
import { commissionCompany } from "../test/commission-company.ts";
import {
  addMember,
  createTestApp,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { asUser, newProgram, parsed } from "../test/programs.ts";

// The Checkout session Stripe has, as the owner comes back.
let finished: Record<string, unknown> = {};
const ourStripe = fakeStripe(({ method, path }) => {
  if (path === "/v1/customers")
    return { status: 200, body: { id: "cus_ours", object: "customer" } };
  if (method === "GET" && path.startsWith("/v1/checkout/sessions/"))
    return { status: 200, body: finished };
  return {
    status: 200,
    body: {
      id: "cs_1",
      object: "checkout.session",
      url: "https://checkout.stripe.test/cs_1",
    },
  };
})("sk_test_ours");

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({
    ourStripe,
    billing: {
      defaults: {
        priceId: "price_zero",
        plan: {
          model: "monthly_fee",
          freeUpTo: money(1_000_000n, "USD"),
          fee: money(4_900n, "USD"),
        },
        basis: "affiliate_revenue",
      },
      webhookSecret: "whsec_billing_test",
    },
  });
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

/** A workspace from before a card was asked for: a program, no card yet. */
async function company() {
  const c = await commissionCompany(t);
  await t.deps.db
    .insert(earlierWorkspaces)
    .values({ workspaceId: c.workspaceId });
  const get = (path: string, cookie = c.cookie) =>
    t.app.request(`${c.base}${path}`, asUser(cookie, "GET"));
  const status = async () => parsed(get("/billing"), BillingJson);
  const subscribe = (subscriptionStatus: string) =>
    t.deps.db.insert(workspaceBilling).values({
      workspaceId: c.workspaceId,
      livemode: false,
      stripeCustomerId: `cus_${crypto.randomUUID()}`,
      stripeSubscriptionId: "sub_1",
      subscriptionStatus,
    });
  return { ...c, get, status, subscribe };
}

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

/** October's fee, due for `days` as its owner was told, with no invoice. */
const owe = (workspaceId: string, days: number) =>
  t.deps.db.insert(billingCharges).values({
    workspaceId,
    livemode: false,
    month: "2026-10",
    usage: 1_200_000n,
    amount: 4_900n,
    standalone: true,
    noticedAt: daysAgo(days + 7),
    chargeFrom: daysAgo(days),
  });

describe("a workspace's billing problems", () => {
  it("works without a card while it owes nothing", async () => {
    const c = await company();
    expect((await c.get("/programs")).status).toBe(200);
    expect((await c.status()).standing).toBeNull();
  });

  it("warns once a fee is owed with no card, and locks a week after it was due", async () => {
    const c = await company();
    await owe(c.workspaceId, 1);
    expect((await c.get("/programs")).status).toBe(200);
    expect((await c.status()).standing).toMatchObject({
      problem: "card_needed",
      stage: "warning",
      month: "2026-10",
      fee: { amount: "4900", currency: "USD" },
      payUrl: null,
    });

    await t.deps.db
      .update(billingCharges)
      .set({ chargeFrom: daysAgo(8) })
      .where(eq(billingCharges.workspaceId, c.workspaceId));
    const programs = await c.get("/programs");
    expect(programs.status).toBe(402);
    expect(await programs.json()).toEqual({
      error: "workspace_locked",
      reason: "card_needed",
    });
    const checkout = await t.app.request(
      `${c.base}/billing/checkout?returnTo=workspace`,
      asUser(c.cookie, "POST", { country: "FR" }),
    );
    expect(checkout.status).toBe(200);
  });

  it("doesn't warn about a fee its owner hasn't been told about, or before its day", async () => {
    const c = await company();
    await owe(c.workspaceId, -3);
    expect(await c.status()).toMatchObject({
      standing: null,
      upcomingFee: {
        month: "2026-10",
        amount: { amount: "4900", currency: "USD" },
      },
    });
    await t.deps.db
      .update(billingCharges)
      .set({ noticedAt: null, chargeFrom: null })
      .where(eq(billingCharges.workspaceId, c.workspaceId));
    expect(await c.status()).toMatchObject({
      standing: null,
      upcomingFee: null,
    });
  });

  it("warns for a week when a payment fails, then locks", async () => {
    const c = await company();
    await c.subscribe("active");
    expect((await c.status()).standing).toBeNull();
    const failSince = (days: number) =>
      t.deps.db
        .update(workspaceBilling)
        .set({ subscriptionStatus: "past_due", problemSince: daysAgo(days) })
        .where(eq(workspaceBilling.workspaceId, c.workspaceId));

    await failSince(1);
    expect((await c.get("/programs")).status).toBe(200);
    expect((await c.status()).standing).toMatchObject({
      problem: "payment_failed",
      stage: "warning",
    });

    await failSince(8);
    expect(await (await c.get("/programs")).json()).toMatchObject({
      reason: "payment_failed",
    });
  });

  it("locks over a declined fee a week on, until it's settled", async () => {
    const c = await company();
    await c.subscribe("active");
    await t.deps.db.insert(billingCharges).values({
      workspaceId: c.workspaceId,
      livemode: false,
      month: "2026-10",
      usage: 1_200_000n,
      amount: 4_900n,
      standalone: true,
      stripeInvoiceId: "in_1",
      payUrl: "https://invoice.stripe.test/in_1",
      declinedAt: daysAgo(8),
    });
    expect(await (await c.get("/programs")).json()).toMatchObject({
      reason: "fee_unpaid",
    });
    expect((await c.status()).standing).toMatchObject({
      problem: "fee_unpaid",
      stage: "locked",
      month: "2026-10",
      fee: { amount: "4900", currency: "USD" },
      payUrl: "https://invoice.stripe.test/in_1",
    });

    await t.deps.db
      .update(billingCharges)
      .set({ settledAt: new Date() })
      .where(eq(billingCharges.workspaceId, c.workspaceId));
    expect((await c.get("/programs")).status).toBe(200);
  });

  it("stops recording clicks two weeks on", async () => {
    const c = await company();
    await c.subscribe("past_due");
    const click = async () => {
      const res = await t.app.request("/v1/track/click", {
        method: "POST",
        headers: {
          "Content-Type": "text/plain",
          // A real browser's: clicks from bots aren't recorded.
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        },
        body: JSON.stringify({ key: c.workspaceId, code: "ada-lovelace" }),
      });
      return ((await res.json()) as { clickId: string | null }).clickId;
    };
    const since = (days: number) =>
      t.deps.db
        .update(workspaceBilling)
        .set({ problemSince: daysAgo(days) })
        .where(eq(workspaceBilling.workspaceId, c.workspaceId));
    await since(10);
    expect(await click()).not.toBeNull();
    await since(15);
    expect(await click()).toBeNull();
  });

  it("is still a 404 to someone outside it", async () => {
    const c = await company();
    const stranger = await signUp(t.app, `${crypto.randomUUID()}@x.test`);
    expect((await c.get("/programs", stranger)).status).toBe(404);
  });
});

describe("unlocking", () => {
  const confirm = (c: { base: string; cookie: string }) =>
    t.app.request(
      `${c.base}/billing/checkout/confirm`,
      asUser(c.cookie, "POST", { sessionId: "cs_test_1" }),
    );
  const start = (c: { base: string; cookie: string }) =>
    t.app.request(
      `${c.base}/billing/checkout`,
      asUser(c.cookie, "POST", { country: "FR" }),
    );
  const session = (workspaceId: string) => ({
    id: "cs_test_1",
    object: "checkout.session",
    mode: "subscription",
    status: "complete",
    customer: "cus_ours",
    client_reference_id: workspaceId,
    subscription: { id: "sub_1", customer: "cus_ours", status: "active" },
  });

  it("opens the moment the owner comes back from Checkout", async () => {
    const c = await company();
    await start(c);
    finished = session(c.workspaceId);
    const confirmed = await parsed(confirm(c), BillingJson);
    expect(confirmed.standing).toBeNull();
    expect((await c.get("/programs")).status).toBe(200);
  });

  it("never takes another workspace's Checkout, or an unfinished one", async () => {
    const c = await company();
    await start(c);
    finished = session("someone-else");
    expect((await confirm(c)).status).toBe(409);
    finished = { ...session(c.workspaceId), status: "open" };
    expect((await confirm(c)).status).toBe(409);
    finished = { ...session(c.workspaceId), customer: "cus_theirs" };
    expect((await confirm(c)).status).toBe(409);
    expect((await c.status()).subscription).toBeNull();
  });

  it("never lets an old Checkout swap out the live subscription", async () => {
    const c = await company();
    await start(c);
    await t.deps.db
      .update(workspaceBilling)
      .set({ stripeSubscriptionId: "sub_live", subscriptionStatus: "active" })
      .where(eq(workspaceBilling.workspaceId, c.workspaceId));
    finished = {
      ...session(c.workspaceId),
      subscription: { id: "sub_1", customer: "cus_ours", status: "canceled" },
    };
    expect((await confirm(c)).status).toBe(409);
    expect((await c.status()).subscription?.status).toBe("active");
  });

  it("refuses a locked workspace's new programs too", async () => {
    const c = await company();
    await owe(c.workspaceId, 8);
    const create = await t.app.request(
      `${c.base}/programs`,
      asUser(c.cookie, "POST", newProgram({ approval: "auto" })),
    );
    expect(create.status).toBe(402);
  });

  it("gives Stripe's pay page to the owner only", async () => {
    const c = await company();
    await c.subscribe("active");
    await t.deps.db.insert(billingCharges).values({
      workspaceId: c.workspaceId,
      livemode: false,
      month: "2026-10",
      usage: 1_200_000n,
      amount: 4_900n,
      standalone: true,
      stripeInvoiceId: "in_1",
      payUrl: "https://invoice.stripe.test/in_1",
    });
    const member = await addMember(t, {
      workspaceId: c.workspaceId,
      email: `${crypto.randomUUID()}@x.test`,
      role: "member",
    });
    const seen = await parsed(c.get("/billing", member), BillingJson);
    expect(seen.standing).toMatchObject({
      problem: "fee_unpaid",
      payUrl: null,
    });
  });
});
