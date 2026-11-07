import { migrationConnectors, stripeConnections } from "@dop/db";
import { ConnectorStatus, processConnector } from "@dop/migrations/connectors";
import { eq } from "drizzle-orm";
import { expect } from "vitest";
import { backgroundContext } from "./background-migrations.ts";
import type { TestApp } from "./harness.ts";
import { asUser } from "./programs.ts";
export async function connectorContext(t: TestApp) {
  const ctx = await backgroundContext(t);
  await t.deps.db.insert(stripeConnections).values({
    workspaceId: ctx.workspaceId,
    stripeAccountId: "acct_connector",
    livemode: false,
    method: "restricted_key",
    apiKeyCiphertext: t.cipher.encrypt("rk_test_connector"),
  });
  const id = crypto.randomUUID();
  const response = await t.app.request(
    `${ctx.base}/connectors`,
    asUser(ctx.cookie, "POST", {
      id,
      source: "rewardful",
      apiKey: "private-source-key",
    }),
  );
  expect(response.status).toBe(202);
  expect(JSON.stringify(await response.json())).not.toContain(
    "private-source-key",
  );
  return { ...ctx, id };
}
/** The fixture's one referral: a sign-up, or a customer who paid. */
function rewardfulReferral(options: {
  paid?: boolean;
  stripeCustomerId?: string;
}) {
  return {
    id: "referral1",
    created_at: "2026-01-01T00:00:00Z",
    conversion_state: options.paid ? "conversion" : "lead",
    ...(options.paid && { became_conversion_at: "2026-01-02T00:00:00Z" }),
    affiliate: { id: "promoter1", campaign: { id: "campaign1" } },
    customer: { id: "source-user1", email: "customer@example.test" },
    stripe_customer_id: options.stripeCustomerId,
  };
}

export function rewardfulSource(
  options: {
    amount?: number;
    customer?: boolean;
    /** The referred customer converted (paid), rather than only signing up. */
    paid?: boolean;
    payout?: boolean;
    pending?: boolean;
    /** The commission's due_at; by default long past. */
    dueAt?: string;
    stripeCustomerId?: string;
    campaignPaymentLimit?: number;
    affiliateName?: string;
    token?: string;
    /** A PayPal email the affiliate confirmed in Rewardful. */
    paypalEmail?: string;
    /** Discount codes the affiliate has, as Rewardful lists them. */
    coupons?: string[];
    /** The Stripe coupon referred customers get. */
    customerCoupon?: string;
  } = {},
): typeof fetch {
  return (input) => {
    const url = new URL(String(input));
    const resource = url.pathname.split("/").at(-1);
    const records: Record<string, object[]> = {
      campaigns: [
        {
          id: "campaign1",
          name: "Source partners",
          url: "https://merchant.example",
          reward_type: "percent",
          commission_percent: 30,
          max_commissions: options.campaignPaymentLimit ?? null,
          max_commission_period_months: null,
          days_before_referrals_expire: 60,
          days_until_commissions_are_due: 30,
          parameter_type: "query",
          stripe_coupon_id: options.customerCoupon ?? null,
        },
      ],
      affiliates: [rewardfulAffiliate(options)],
      referrals: options.customer ? [rewardfulReferral(options)] : [],
      commissions: [
        {
          id: "commission1",
          amount: options.amount ?? 12345,
          currency: "USD",
          state: options.pending ? "pending" : "due",
          due_at: options.dueAt ?? "2026-02-01T00:00:00Z",
          paid_at: null,
          campaign: { id: "campaign1" },
          sale: {
            id: "sale1",
            charged_at: "2026-01-01T00:00:00Z",
            stripe_charge_id: "ch_source1",
            affiliate: { id: "promoter1" },
            referral: { id: "referral1" },
          },
        },
      ],
      affiliate_coupons: (options.coupons ?? []).map((token, n) => ({
        id: `coupon${n}`,
        affiliate_id: "promoter1",
        token,
        archived: false,
      })),
      payouts: options.payout
        ? [
            {
              id: "payout1",
              state: "processing",
              paid_at: null,
              affiliate: { id: "promoter1" },
              commissions: [{ id: "commission1" }],
            },
          ]
        : [],
    };
    return Promise.resolve(
      Response.json({
        data: records[resource ?? ""] ?? [],
        pagination: { next_page: null },
      }),
    );
  };
}

/** The source's one affiliate, as Rewardful returns it expanded. */
function rewardfulAffiliate(options: {
  affiliateName?: string;
  token?: string;
  paypalEmail?: string;
}) {
  const token = options.token ?? "ada-source";
  return {
    id: "promoter1",
    first_name: options.affiliateName ?? "Ada",
    last_name: "Partner",
    email: "ada@connector.example",
    state: "active",
    campaign: { id: "campaign1" },
    links: [
      {
        id: "link1",
        token,
        url: `https://merchant.example/?via=${token}`,
      },
    ],
    paypal_email: options.paypalEmail ?? null,
    paypal_email_confirmed_at: options.paypalEmail
      ? "2025-06-01T00:00:00Z"
      : null,
  };
}

type DriveOptions = {
  verifyStripeCustomer?: Parameters<
    typeof processConnector
  >[0]["verifyStripeCustomer"];
  findStripePromotionCode?: Parameters<
    typeof processConnector
  >[0]["findStripePromotionCode"];
  findStripeCustomerByEmail?: Parameters<
    typeof processConnector
  >[0]["findStripeCustomerByEmail"];
  listStripeCustomers?: Parameters<
    typeof processConnector
  >[0]["listStripeCustomers"];
  stopBeforeFinish?: boolean;
};

export async function driveConnector(
  t: TestApp,
  id: string,
  fetch: typeof globalThis.fetch,
  options: DriveOptions = {},
) {
  for (let n = 0; n < 100; n++) {
    const item = await stepConnector(t, id, fetch, options);
    if (!["discovering", "switching"].includes(item.status)) return item;
    if (options.stopBeforeFinish && item.phase === "finish") return item;
  }
  throw new Error("Connector did not finish");
}

/** Runs the connector's next step, if it has one; the connector after it. */
export async function stepConnector(
  t: TestApp,
  id: string,
  fetch: typeof globalThis.fetch,
  options: DriveOptions = {},
) {
  const item = await findTestConnector(t, id);
  if (!["discovering", "switching"].includes(item.status)) return item;
  if (options.stopBeforeFinish && item.phase === "finish") return item;
  await processConnector(
    {
      ...t.deps,
      decrypt: t.cipher.decrypt,
      verifyStripeCustomer:
        options.verifyStripeCustomer ??
        (() => Promise.reject(new Error("Unexpected Stripe lookup"))),
      findStripePromotionCode:
        options.findStripePromotionCode ??
        (() => Promise.reject(new Error("Unexpected Stripe lookup"))),
      // Nobody matches by email unless a test says so.
      findStripeCustomerByEmail:
        options.findStripeCustomerByEmail ??
        (() => Promise.resolve({ status: "none" as const })),
      // An account with no billing tool's labels unless a test says so.
      listStripeCustomers:
        options.listStripeCustomers ??
        (() => Promise.resolve({ customers: [], next: null })),
      webUrl: t.deps.urls.web,
      fetch,
    },
    { connectorId: id, step: item.step },
    new AbortController().signal,
  );
  return findTestConnector(t, id);
}

async function findTestConnector(t: TestApp, id: string) {
  const [item] = await t.deps.db
    .select()
    .from(migrationConnectors)
    .where(eq(migrationConnectors.id, id));
  if (!item) throw new Error("Missing connector");
  return item;
}
/**
 * Answers the first- or last-click question Rewardful's API leaves open, as
 * the owner does on the summary, then lets the summary update.
 */
export async function confirmAttribution(
  t: TestApp,
  ctx: { base: string; cookie: string; id: string },
  fetch: typeof globalThis.fetch,
) {
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/terms`,
    asUser(ctx.cookie, "POST", {
      sourceProgramId: "campaign1",
      attribution: "first_click",
      confirmMatchingTerms: true,
    }),
  );
  expect(response.status).toBe(200);
  await driveConnector(t, ctx.id, fetch);
}

export async function status(
  t: TestApp,
  ctx: { base: string; cookie: string; id: string },
) {
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}`,
    asUser(ctx.cookie, "GET"),
  );
  expect(response.status).toBe(200);
  return ConnectorStatus.parse(await response.json());
}
