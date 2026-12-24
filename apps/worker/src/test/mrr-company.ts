import { money } from "@dop/core";
import { billingCharges, type Database, workspaceBilling } from "@dop/db";
import type { Email } from "@dop/email";
import { createLogger } from "@dop/logger";
import { createJobQueue, jobs } from "@dop/queue";
import type { BillingConfig } from "@dop/stripe";
import { type FakeRequest, fakeStripe, stripeList } from "@dop/stripe/testing";
import { asc } from "drizzle-orm";
import { collectMonthlyFees } from "../billing/fees.ts";
import { recordMrr } from "../billing/mrr.ts";
import { registerEmailJob } from "../email.ts";
import { saleCommission } from "./billing.ts";
import { seedProgram } from "./fixtures.ts";

const mrrTerms: BillingConfig = {
  priceId: "price_zero",
  plan: {
    model: "monthly_fee",
    freeUpTo: money(1_000_000n, "USD"),
    fee: money(4_900n, "USD"),
  },
  basis: "mrr",
};

/** Our Stripe, where every fee invoice is paid at once. */
function ourStripe() {
  const requests: FakeRequest[] = [];
  let month = "";
  const stripe = fakeStripe((request) => {
    requests.push(request);
    const { method, path, body } = request;
    if (method === "GET" && path === "/v1/invoices")
      return { status: 200, body: stripeList([]) };
    if (path === "/v1/invoiceitems")
      return { status: 200, body: { id: "ii_1", object: "invoiceitem" } };
    month = body.get("metadata[month]") ?? month;
    const metadata = { kind: "usage_fee", month };
    const isNew = path === "/v1/invoices";
    return {
      status: 200,
      body: {
        id: `in_${month}`,
        object: "invoice",
        metadata,
        total: isNew ? 0 : 4_900,
        status: isNew ? "draft" : "paid",
        lines: stripeList(isNew ? [] : [{ amount: 4_900, metadata }]),
      },
    };
  })("sk_test_ours");
  return {
    stripe,
    posts: () => requests.filter(({ method }) => method === "POST").length,
  };
}

/** The company's own Stripe, with one subscription worth `cents` a month. */
const companyStripe = (cents: number, currency: string) =>
  fakeStripe(() => ({
    status: 200,
    body: stripeList([
      {
        created: 0,
        items: {
          data: [
            {
              quantity: 1,
              price: {
                currency,
                unit_amount: cents,
                recurring: { interval: "month", interval_count: 1 },
              },
            },
          ],
        },
      },
    ]),
  }))("rk_test_company");

/**
 * A company billed on its MRR ($49 above $10,000), with the clock and its
 * MRR in the test's hands. Use dates ahead of now: emails expire.
 */
export async function mrrCompany(db: Database, options: { card?: boolean }) {
  const seeded = await seedProgram(db);
  const { workspaceId } = seeded;
  if (options.card !== false) {
    await db.insert(workspaceBilling).values({
      workspaceId,
      livemode: false,
      stripeCustomerId: "cus_ours",
      stripeSubscriptionId: "sub_1",
      subscriptionStatus: "active",
    });
  }
  const boss = createJobQueue(db);
  const logger = createLogger("worker", "silent");
  const { stripe, posts } = ourStripe();
  const deps = {
    db,
    livemode: false,
    billing: mrrTerms,
    billingStripe: stripe,
    logger,
    notify: { db, boss, logger, webUrl: "https://app.example.test" },
  };
  const emails = async () =>
    (await boss.findJobs<Email>(jobs.email.name)).map(({ data }) => data);
  let delivered = 0;
  return {
    ...seeded,
    deps,
    /** Requests that change something in our Stripe: charging a fee. */
    posts,
    emails,
    /** Reads the company's MRR, in dollars. */
    read: (now: Date, dollars: number, currency = "usd") =>
      recordMrr(
        {
          ...deps,
          stripeFor: async () => companyStripe(dollars * 100, currency),
        },
        { workspaceId, now },
      ),
    collect: (now: Date) => collectMonthlyFees(deps, { now, workspaceId }),
    sale: (paidAt: Date, dollars: bigint) =>
      saleCommission(db, seeded, { base: dollars * 100n, paidAt }),
    charges: () =>
      db.select().from(billingCharges).orderBy(asc(billingCharges.month)),
    /** Runs the real email job over the new emails; `send` may fail. */
    deliver: async (send: () => Promise<void> = () => Promise.resolve()) => {
      const all = await emails();
      const fresh = all.slice(delivered);
      delivered = all.length;
      const handlers: ((batch: unknown[]) => Promise<void>)[] = [];
      registerEmailJob(
        {
          work: (...args: unknown[]) => {
            handlers.push(args[2] as (typeof handlers)[number]);
          },
        } as never,
        { db, logger, emailTransport: { send } },
      );
      for (const data of fresh) {
        await handlers[0]?.([
          { id: crypto.randomUUID(), data, retryCount: 0, retryLimit: 1 },
        ]);
      }
      return fresh;
    },
  };
}
