import { money } from "@dop/core";
import { billingCharges, createDb, queueJobs, workspaceBilling } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { createLogger } from "@dop/logger";
import { createJobQueue } from "@dop/queue";
import type { BillingConfig } from "@dop/stripe";
import { type FakeRequest, fakeStripe, stripeList } from "@dop/stripe/testing";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { billingEvent } from "../test/billing.ts";
import { seedProgram } from "../test/fixtures.ts";
import { chargeSavedCard } from "./card.ts";
import { processBillingEvent } from "./events.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
beforeEach(() => resetDatabase(url));
afterAll(() => close());

const logger = createLogger("worker", "silent");
const boss = createJobQueue(db);
const fixedFee: BillingConfig = {
  priceId: "price_zero",
  plan: {
    model: "monthly_fee",
    freeUpTo: money(1_000_000n, "USD"),
    fee: money(4_900n, "USD"),
  },
  basis: "affiliate_revenue",
};
const PAY_URL = "https://invoice.stripe.test/in_1";
const now = new Date();

/** A subscriber whose October fee was declined. */
async function declinedSubscriber() {
  const seeded = await seedProgram(db);
  await db.insert(workspaceBilling).values({
    workspaceId: seeded.workspaceId,
    livemode: false,
    stripeCustomerId: "cus_ours",
    stripeSubscriptionId: "sub_1",
    subscriptionStatus: "active",
  });
  await db.insert(billingCharges).values({
    workspaceId: seeded.workspaceId,
    livemode: false,
    month: "2026-10",
    usage: 1_200_000n,
    amount: 4_900n,
    standalone: true,
    stripeInvoiceId: "in_1",
    payUrl: PAY_URL,
    declinedAt: new Date(now.getTime() - 8 * 24 * 60 * 60 * 1000),
  });
  return seeded;
}

/** Our Stripe account, where the customer has just saved `pm_new`. */
function ourStripe() {
  const requests: FakeRequest[] = [];
  const invoice = (status: string) => ({
    id: "in_1",
    object: "invoice",
    status,
    hosted_invoice_url: PAY_URL,
    lines: stripeList([]),
  });
  const stripe = fakeStripe((request) => {
    requests.push(request);
    const { path } = request;
    if (path === "/v1/customers/cus_ours") {
      const settings = { default_payment_method: "pm_new" };
      return {
        status: 200,
        body: {
          id: "cus_ours",
          object: "customer",
          invoice_settings: settings,
        },
      };
    }
    if (path.startsWith("/v1/subscriptions/")) {
      const subscription = {
        status: "active",
        default_payment_method: "pm_old",
      };
      return {
        status: 200,
        body: { id: "sub_1", object: "subscription", ...subscription },
      };
    }
    if (path.endsWith("/pay")) return { status: 200, body: invoice("paid") };
    return { status: 200, body: invoice("open") };
  })("sk_test_ours");
  return { stripe, requests };
}

describe("a new card saved in the portal", () => {
  it("is queued to be tried when Stripe says the default card changed", async () => {
    const seeded = await declinedSubscriber();
    const changed = await billingEvent(db, {
      type: "customer.updated",
      created: now,
      object: { id: "cus_ours", object: "customer" },
      previous: { invoice_settings: { default_payment_method: "pm_old" } },
    });
    const renamed = await billingEvent(db, {
      type: "customer.updated",
      created: now,
      object: { id: "cus_ours", object: "customer" },
      previous: { name: "Old name" },
    });
    await processBillingEvent({ db, logger, boss }, renamed.id);
    expect(await db.select().from(queueJobs)).toEqual([]);
    await processBillingEvent({ db, logger, boss }, changed.id);
    const queued = await db.select().from(queueJobs);
    expect(queued.map(({ name, data }) => ({ name, data }))).toEqual([
      { name: "billing-card", data: { workspaceId: seeded.workspaceId } },
    ]);
  });

  it("pays the declined fee with it at once, and charges it from now on", async () => {
    const seeded = await declinedSubscriber();
    const { stripe, requests } = ourStripe();
    const deps = {
      db,
      livemode: false,
      billing: fixedFee,
      billingStripe: stripe,
      notify: { boss, webUrl: "https://app.test" },
    };
    expect(
      await chargeSavedCard(deps, { workspaceId: seeded.workspaceId, now }),
    ).toEqual({ paid: 1 });

    const posts = requests.filter((r) => r.method === "POST");
    expect(
      posts.map((r) => ({
        path: r.path,
        card:
          r.body.get("default_payment_method") ?? r.body.get("payment_method"),
      })),
    ).toEqual([
      { path: "/v1/subscriptions/sub_1", card: "pm_new" },
      { path: "/v1/invoices/in_1/pay", card: "pm_new" },
    ]);
    const [charge] = await db.select().from(billingCharges);
    expect(charge?.settledAt).toEqual(now);
    const emails = (await db.select().from(queueJobs)).filter(
      ({ name }) => name === "email",
    );
    expect(emails).toHaveLength(1);

    // Tried again (a job retry): it's paid, so nothing is charged twice.
    expect(
      await chargeSavedCard(deps, { workspaceId: seeded.workspaceId, now }),
    ).toEqual({ paid: 0 });
    expect(requests.filter((r) => r.path.endsWith("/pay"))).toHaveLength(1);
  });
});
