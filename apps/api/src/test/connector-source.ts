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
export function rewardfulSource(
  options: {
    amount?: number;
    customer?: boolean;
    payout?: boolean;
    pending?: boolean;
    stripeCustomerId?: string;
    campaignPaymentLimit?: number;
    affiliateName?: string;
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
        },
      ],
      affiliates: [
        {
          id: "promoter1",
          first_name: options.affiliateName ?? "Ada",
          last_name: "Partner",
          email: "ada@connector.example",
          state: "active",
          campaign: { id: "campaign1" },
          links: [
            {
              id: "link1",
              token: "ada-source",
              url: "https://merchant.example/?via=ada-source",
            },
          ],
        },
      ],
      referrals: options.customer
        ? [
            {
              id: "referral1",
              created_at: "2026-01-01T00:00:00Z",
              conversion_state: "lead",
              affiliate: { id: "promoter1", campaign: { id: "campaign1" } },
              customer: { id: "source-user1", email: "customer@example.test" },
              stripe_customer_id: options.stripeCustomerId,
            },
          ]
        : [],
      commissions: [
        {
          id: "commission1",
          amount: options.amount ?? 12345,
          currency: "USD",
          state: options.pending ? "pending" : "due",
          due_at: "2026-02-01T00:00:00Z",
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
export async function driveConnector(
  t: TestApp,
  id: string,
  fetch: typeof globalThis.fetch,
  options: {
    verifyStripeCustomer?: Parameters<
      typeof processConnector
    >[0]["verifyStripeCustomer"];
    stopBeforeFinish?: boolean;
  } = {},
) {
  for (let n = 0; n < 100; n++) {
    const [item] = await t.deps.db
      .select()
      .from(migrationConnectors)
      .where(eq(migrationConnectors.id, id));
    if (!item) throw new Error("Missing connector");
    if (!["discovering", "switching"].includes(item.status)) return item;
    if (options.stopBeforeFinish && item.phase === "finish") return item;
    await processConnector(
      {
        ...t.deps,
        decrypt: t.cipher.decrypt,
        verifyStripeCustomer:
          options.verifyStripeCustomer ??
          (() => Promise.reject(new Error("Unexpected Stripe lookup"))),
        webUrl: t.deps.urls.web,
        fetch,
      },
      { connectorId: id, step: item.step },
      new AbortController().signal,
    );
  }
  throw new Error("Connector did not finish");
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
