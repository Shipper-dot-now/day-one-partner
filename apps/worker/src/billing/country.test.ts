import { billingCharges, createDb, workspaceBilling } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import type { JobRegistry } from "@dop/queue";
import { jobs } from "@dop/queue";
import { type FakeRequest, fakeStripe, stripeList } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, inject, it } from "vitest";
import { mrrCompany } from "../test/mrr-company.ts";
import { chargeSavedCard } from "./card.ts";
import { collectMonthlyFees } from "./fees.ts";
import { registerBillingJobs } from "./jobs.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 3 });
beforeEach(() => resetDatabase(url));
afterAll(() => close());

const now = new Date(Date.UTC(2099, 3, 8, 4));

type Countries = { card?: string; saved?: string; customer?: string };

/** Our Stripe, with these billing countries, and what it was asked to do. */
function stripeWith(countries: Countries) {
  const requests: FakeRequest[] = [];
  const card = (country?: string) => ({
    id: `pm_${country}`,
    billing_details: { address: { country: country ?? null } },
    card: { country: "AE" },
  });
  const metadata = { kind: "usage_fee", month: "2099-04" };
  const stripe = fakeStripe((request) => {
    requests.push(request);
    const { method, path } = request;
    if (path.startsWith("/v1/subscriptions/"))
      return {
        status: 200,
        body: {
          id: "sub_1",
          status: "active",
          default_payment_method: card(countries.card ?? "FR"),
          customer: {
            id: "cus_ours",
            address: { country: countries.customer ?? "FR" },
            invoice_settings: {
              default_payment_method: countries.saved && card(countries.saved),
            },
          },
        },
      };
    if (path.startsWith("/v1/customers/"))
      return { status: 200, body: { id: "cus_ours", invoice_settings: {} } };
    if (method === "GET" && path === "/v1/invoices")
      return { status: 200, body: stripeList([]) };
    return {
      status: 200,
      body: {
        id: "in_1",
        status: "paid",
        total: 4_900,
        metadata,
        lines: stripeList([{ amount: 4_900, metadata }]),
      },
    };
  })("sk_test_ours");
  return {
    stripe,
    charged: () => requests.some(({ path }) => path.includes("/v1/invoice")),
    cancelled: () => requests.some(({ method }) => method === "DELETE"),
    requests,
  };
}

/** A company whose April fee was announced and is due now. */
async function due(countries: Countries, billingCountry: string | null = "FR") {
  const c = await mrrCompany(db, {});
  await db
    .update(workspaceBilling)
    .set({ billingCountry })
    .where(eq(workspaceBilling.workspaceId, c.workspaceId));
  await db.insert(billingCharges).values({
    workspaceId: c.workspaceId,
    livemode: false,
    month: "2099-04",
    usage: 1_200_000n,
    amount: 4_900n,
    standalone: true,
    noticedAt: new Date(Date.UTC(2099, 3, 1)),
    chargeFrom: now,
  });
  const ours = stripeWith(countries);
  return {
    ...ours,
    workspaceId: c.workspaceId,
    deps: { ...c.deps, billingStripe: ours.stripe },
  };
}
const row = async () => (await db.select().from(workspaceBilling))[0];

it.each([
  ["the card's billing address", { card: "AE" }],
  ["the card saved in the portal", { saved: "AE" }],
  ["the customer's address", { customer: "AE" }],
])("charges nothing once %s is in the UAE", async (_, countries) => {
  const c = await due(countries);
  const input = { now, workspaceId: c.workspaceId };
  expect(await collectMonthlyFees(c.deps, input)).toEqual({
    charged: 0,
    failed: 0,
  });
  expect(c.charged()).toBe(false);
  expect(c.cancelled()).toBe(true);
  expect(await row()).toMatchObject({
    subscriptionStatus: "canceled",
    countryRefusedAt: now,
  });
  // The next run has no card to charge.
  await collectMonthlyFees(c.deps, input);
  expect(c.charged()).toBe(false);
});

it("charges a card issued in the UAE when it's billed elsewhere", async () => {
  const c = await due({});
  const input = { now, workspaceId: c.workspaceId };
  expect((await collectMonthlyFees(c.deps, input)).charged).toBe(1);
});

it("leaves a card from before we asked for a country as it is", async () => {
  const c = await due({ card: "AE" }, null);
  const input = { now, workspaceId: c.workspaceId };
  expect((await collectMonthlyFees(c.deps, input)).charged).toBe(1);
  expect(c.cancelled()).toBe(false);
});

it("never retries an unpaid fee on a new card billed in the UAE", async () => {
  const c = await due({ saved: "AE" });
  await db
    .update(billingCharges)
    .set({ stripeInvoiceId: "in_1" })
    .where(eq(billingCharges.workspaceId, c.workspaceId));
  const paid = await chargeSavedCard(c.deps, {
    workspaceId: c.workspaceId,
    now,
  });
  expect(paid).toEqual({ paid: 0 });
  expect(c.charged()).toBe(false);
});

it("checks a new card even if its owner never comes back from Stripe", async () => {
  const c = await due({ card: "AE" });
  const handlers = new Map<string, (batch: unknown[]) => Promise<void>>();
  registerBillingJobs(
    {
      work: (name: string, _: unknown, handler: never) =>
        handlers.set(name, handler),
      schedule: () => {},
    } as unknown as JobRegistry,
    c.deps as never,
  );
  await handlers.get(jobs.billingResume.name)?.([
    { data: { workspaceId: c.workspaceId } },
  ]);
  expect(c.cancelled()).toBe(true);
  expect((await row())?.subscriptionStatus).toBe("canceled");
});
