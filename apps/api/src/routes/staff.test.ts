import { billingMonth, money } from "@dop/core";
import { billingTerms, user } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { type FakeRequest, fakeStripe } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BillingJson } from "../billing/json.ts";
import { StaffBillingJson } from "../billing/terms-json.ts";
import {
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { asUser, parsed } from "../test/programs.ts";

const STAFF = "staff@dayonepartner.test";
/** Prices in our Stripe account: a $49 flat one and a $0 one. */
const prices: Record<string, object> = {
  price_flat: { unit_amount: 4900 },
  price_zero: { unit_amount: 0 },
  price_yearly: {
    unit_amount: 4900,
    recurring: { interval: "year", interval_count: 1 },
  },
};
const requests: FakeRequest[] = [];
const ourStripe = fakeStripe((request) => {
  requests.push(request);
  const id = request.path.split("/").at(-1) ?? "";
  const price = prices[id];
  if (!price) {
    return {
      status: 404,
      body: {
        error: {
          type: "invalid_request_error",
          code: "resource_missing",
          message: `No such price: '${id}'`,
        },
      },
    };
  }
  return {
    status: 200,
    body: {
      id,
      object: "price",
      active: true,
      currency: "usd",
      recurring: { interval: "month", interval_count: 1 },
      ...price,
    },
  };
})("sk_test_ours");

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({
    ourStripe,
    staffEmails: [STAFF],
    billing: {
      defaults: {
        priceId: "price_flat",
        plan: { model: "flat", freeUpTo: money(1_000_000n, "USD") },
        basis: "affiliate_revenue",
      },
      webhookSecret: "whsec_billing_test",
    },
  });
});
beforeEach(async () => {
  requests.length = 0;
  await resetDatabase(t.databaseUrl);
});
afterAll(() => t.close());

/** A signed-in user; staff only once their email is verified. */
async function person(email: string, verified = true) {
  const cookie = await signUp(t.app, email);
  await t.deps.db
    .update(user)
    .set({ emailVerified: verified })
    .where(eq(user.email, email));
  return cookie;
}

const thisMonth = billingMonth(new Date());
const nextMonth = billingMonth(
  new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1)),
);
const percentage = (startsMonth: string, freeUpToUsd = "10000") => ({
  startsMonth,
  model: "percentage" as const,
  freeUpToUsd,
  ratePercent: "1.5",
  basis: "affiliate_revenue" as const,
  priceId: "price_zero",
});
const fixedFee = (
  startsMonth: string,
  monthlyFeeUsd: string | null = "49",
) => ({
  startsMonth,
  model: "monthly_fee" as const,
  freeUpToUsd: "10000",
  ratePercent: null,
  monthlyFeeUsd,
  basis: "affiliate_revenue" as const,
  priceId: "price_zero",
});
const flat = (startsMonth: string, freeUpToUsd = "10000") => ({
  startsMonth,
  model: "flat" as const,
  freeUpToUsd,
  ratePercent: null,
  basis: "affiliate_revenue" as const,
  priceId: "price_flat",
});

describe("who is staff", () => {
  it("is only a listed email that has been verified", async () => {
    const staff = await person(STAFF);
    const unverified = await person(`STAFF-${crypto.randomUUID()}@x.test`);
    const other = await person(`someone-${crypto.randomUUID()}@x.test`);

    const me = (cookie: string) =>
      t.app.request("/v1/me/staff", asUser(cookie, "GET"));
    expect(await (await me(staff)).json()).toEqual({ staff: true });
    expect(await (await me(other)).json()).toEqual({ staff: false });
    expect(await (await me(unverified)).json()).toEqual({ staff: false });

    const view = await t.app.request(
      "/v1/staff/billing-terms",
      asUser(other, "GET"),
    );
    expect(view.status).toBe(403);
    const save = await t.app.request(
      "/v1/staff/billing-terms",
      asUser(other, "POST", flat(nextMonth)),
    );
    expect(save.status).toBe(403);
    expect(await t.deps.db.select().from(billingTerms)).toEqual([]);
  });

  it("doesn't let an unverified account in, even with a staff email", async () => {
    const pretender = await person(STAFF, false);
    const view = await t.app.request(
      "/v1/staff/billing-terms",
      asUser(pretender, "GET"),
    );
    expect(view.status).toBe(401);
  });
});

describe("billing terms", () => {
  it("starts on the env's defaults", async () => {
    const staff = await person(STAFF);
    const view = await parsed(
      t.app.request("/v1/staff/billing-terms", asUser(staff, "GET")),
      StaffBillingJson,
    );
    expect(view).toMatchObject({
      enabled: true,
      thisMonth,
      current: {
        startsMonth: null,
        model: "flat",
        freeUpTo: { amount: "1000000", currency: "USD" },
        priceId: "price_flat",
      },
      saved: [],
    });
  });

  it("raises the free limit from this month, and companies see it straight away", async () => {
    const staff = await person(STAFF);
    const saved = await parsed(
      t.app.request(
        "/v1/staff/billing-terms",
        asUser(staff, "POST", flat(thisMonth, "20000")),
      ),
      StaffBillingJson,
    );
    expect(saved.current).toMatchObject({
      startsMonth: thisMonth,
      freeUpTo: { amount: "2000000", currency: "USD" },
      savedBy: STAFF,
    });
    expect(saved.saved).toHaveLength(1);

    const owner = await signUp(t.app, `owner-${crypto.randomUUID()}@x.test`);
    const workspaceId = await createWorkspace(
      t.app,
      owner,
      `ws-${crypto.randomUUID()}`,
    );
    const status = await parsed(
      t.app.request(
        `/v1/workspaces/${workspaceId}/billing`,
        asUser(owner, "GET"),
      ),
      BillingJson,
    );
    expect(status.plan?.freeUpTo).toEqual({
      amount: "2000000",
      currency: "USD",
    });
  });

  it("waits for next month to switch from flat to percentage", async () => {
    const staff = await person(STAFF);
    const now = await t.app.request(
      "/v1/staff/billing-terms",
      asUser(staff, "POST", percentage(thisMonth)),
    );
    expect(now.status).toBe(422);
    expect(await now.json()).toMatchObject({
      error: "model_switch_this_month",
    });

    const later = await parsed(
      t.app.request(
        "/v1/staff/billing-terms",
        asUser(staff, "POST", percentage(nextMonth)),
      ),
      StaffBillingJson,
    );
    // Scheduled, so this month is still on the defaults.
    expect(later.current).toMatchObject({ model: "flat", startsMonth: null });
    expect(later.saved[0]).toMatchObject({
      startsMonth: nextMonth,
      model: "percentage",
      ratePercent: "1.50",
    });
  });

  it("schedules a fixed fee for each month over the limit", async () => {
    const staff = await person(STAFF);
    const saved = await parsed(
      t.app.request(
        "/v1/staff/billing-terms",
        asUser(staff, "POST", fixedFee(nextMonth)),
      ),
      StaffBillingJson,
    );
    expect(saved.saved[0]).toMatchObject({
      startsMonth: nextMonth,
      model: "monthly_fee",
      ratePercent: null,
      monthlyFee: { amount: "4900", currency: "USD" },
    });
  });

  it("refuses terms Stripe's price can't carry, and past months", async () => {
    const staff = await person(STAFF);
    const attempt = async (body: object) => {
      const response = await t.app.request(
        "/v1/staff/billing-terms",
        asUser(staff, "POST", body),
      );
      expect(response.status).toBe(422);
      return ((await response.json()) as { error: string }).error;
    };
    expect(
      await attempt({ ...percentage(nextMonth), priceId: "price_flat" }),
    ).toBe("price_not_zero");
    expect(await attempt({ ...flat(nextMonth), priceId: "price_yearly" })).toBe(
      "price_not_monthly",
    );
    expect(await attempt({ ...flat(nextMonth), priceId: "price_gone" })).toBe(
      "price_missing",
    );
    expect(await attempt({ ...percentage(nextMonth), ratePercent: null })).toBe(
      "rate_missing",
    );
    expect(await attempt(fixedFee(nextMonth, null))).toBe("fee_missing");
    expect(await attempt(fixedFee(nextMonth, "0"))).toBe("fee_missing");
    expect(
      await attempt({
        ...fixedFee(nextMonth, null),
        model: "flat",
        basis: "mrr",
      }),
    ).toBe("mrr_needs_monthly_fee");
    expect(
      await attempt({ ...fixedFee(nextMonth), priceId: "price_flat" }),
    ).toBe("price_not_zero");
    expect(await attempt(flat("2020-01"))).toBe("month_passed");
    expect(await t.deps.db.select().from(billingTerms)).toEqual([]);
  });
});

describe("without billing's webhook secret", () => {
  it("can't save terms, since subscriptions couldn't be followed", async () => {
    const off = await createTestApp({ ourStripe, staffEmails: [STAFF] });
    try {
      await resetDatabase(off.databaseUrl);
      const cookie = await signUp(off.app, STAFF);
      await off.deps.db
        .update(user)
        .set({ emailVerified: true })
        .where(eq(user.email, STAFF));
      const response = await off.app.request(
        "/v1/staff/billing-terms",
        asUser(cookie, "POST", flat(nextMonth)),
      );
      expect(response.status).toBe(409);
    } finally {
      await off.close();
    }
  });
});
