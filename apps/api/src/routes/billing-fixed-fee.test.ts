import { money } from "@dop/core";
import { fakeStripe } from "@dop/stripe/testing";
import { afterAll, beforeAll, expect, it } from "vitest";
import { BillingJson } from "../billing/json.ts";
import { commissionCompany } from "../test/commission-company.ts";
import { seedCommission } from "../test/commissions.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser, parsed } from "../test/programs.ts";

// The Billing page never calls Stripe to show a workspace its status.
const ourStripe = fakeStripe(() => ({ status: 500, body: {} }))("sk_test_ours");

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({
    ourStripe,
    billing: {
      defaults: {
        priceId: "price_zero",
        plan: {
          model: "monthly_fee",
          freeUpTo: money(500_000n, "USD"),
          fee: money(4_900n, "USD"),
        },
        basis: "affiliate_revenue",
      },
      webhookSecret: "whsec_billing_test",
    },
  });
});
afterAll(() => t.close());

it("on a fixed-fee plan, shows the fee only once the month goes over", async () => {
  const c = await commissionCompany(t);
  const status = () =>
    parsed(
      t.app.request(`${c.base}/billing`, asUser(c.cookie, "GET")),
      BillingJson,
    );
  expect(await status()).toMatchObject({
    plan: {
      model: "monthly_fee",
      ratePercent: null,
      monthlyFee: { amount: "4900", currency: "USD" },
    },
    overLimit: false,
    estimatedFee: { amount: "0", currency: "USD" },
  });

  // A $7,000 referred sale takes the month past the $5,000 limit.
  await seedCommission(t, {
    workspaceId: c.workspaceId,
    amount: 140_000n,
    paidDaysAgo: 0,
  });
  expect(await status()).toMatchObject({
    overLimit: true,
    estimatedFee: { amount: "4900", currency: "USD" },
  });
});
