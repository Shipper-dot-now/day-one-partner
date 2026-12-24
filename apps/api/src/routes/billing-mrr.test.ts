import { money } from "@dop/core";
import {
  billingStarts,
  billingUsage,
  earlierWorkspaces,
  freeWorkspaces,
  workspaceBilling,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { fakeStripe } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BillingJson } from "../billing/json.ts";
import { commissionCompany } from "../test/commission-company.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser, parsed } from "../test/programs.ts";

const ourStripe = fakeStripe(({ path }) => ({
  status: 200,
  body: path.startsWith("/v1/customers")
    ? { id: "cus_ours", object: "customer" }
    : { id: "cs_1", url: "https://checkout.stripe.test/cs_1" },
}))("sk_test_ours");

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
        basis: "mrr",
      },
      webhookSecret: "whsec_billing_test",
    },
  });
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

/** A new company, whose sign-up also made its first program. */
async function company() {
  const c = await commissionCompany(t);
  const get = (path: string) =>
    t.app.request(`${c.base}${path}`, asUser(c.cookie, "GET"));
  return { ...c, get, status: () => parsed(get("/billing"), BillingJson) };
}

describe("a new workspace", () => {
  it("asks for a card before anything else, and opens once it's added", async () => {
    // commissionCompany made its program with no card yet: sign-up can.
    const c = await company();
    const programs = await c.get("/programs");
    expect(programs.status).toBe(402);
    expect(await programs.json()).toEqual({
      error: "workspace_locked",
      reason: "card_required",
    });
    expect(await c.status()).toMatchObject({
      standing: { problem: "card_required", stage: "locked", fee: null },
      keepsEarlierTerms: false,
      estimatedFee: null,
    });
    const checkout = await t.app.request(
      `${c.base}/billing/checkout?returnTo=migrations`,
      asUser(c.cookie, "POST", { country: "FR" }),
    );
    expect(checkout.status).toBe(200);

    await t.deps.db
      .update(workspaceBilling)
      .set({ stripeSubscriptionId: "sub_1", subscriptionStatus: "active" })
      .where(eq(workspaceBilling.workspaceId, c.workspaceId));
    expect((await c.get("/programs")).status).toBe(200);
    expect((await c.status()).standing).toBeNull();
  });

  it("isn't asked for one when it's free", async () => {
    const c = await company();
    await t.deps.db
      .insert(freeWorkspaces)
      .values({ workspaceId: c.workspaceId });
    expect((await c.get("/programs")).status).toBe(200);
  });
});

describe("a workspace from before", () => {
  it("carries on without a card", async () => {
    const c = await company();
    await t.deps.db
      .insert(earlierWorkspaces)
      .values({ workspaceId: c.workspaceId });
    expect((await c.get("/programs")).status).toBe(200);
    expect(await c.status()).toMatchObject({
      standing: null,
      keepsEarlierTerms: true,
    });
  });
});

describe("the Billing page on MRR terms", () => {
  it("shows the MRR we bill on and until when the start is free", async () => {
    const c = await company();
    const scope = { workspaceId: c.workspaceId, livemode: false };
    expect(await c.status()).toMatchObject({
      usage: null,
      freeStartEndsAt: null,
    });
    const now = new Date();
    await t.deps.db.insert(billingUsage).values({
      ...scope,
      month: now.toISOString().slice(0, 7),
      basis: "mrr",
      amount: 5_000_000n,
      otherCurrencies: {},
      computedAt: now,
    });
    await t.deps.db
      .insert(billingStarts)
      .values({ ...scope, startedAt: now, mrr: 5_000_000n });
    expect(await c.status()).toMatchObject({
      usage: { amount: { amount: "5000000", currency: "USD" } },
      overLimit: true,
      freeStartEndsAt: new Date(
        now.getTime() + 30 * 24 * 60 * 60 * 1000,
      ).toISOString(),
    });
  });
});
