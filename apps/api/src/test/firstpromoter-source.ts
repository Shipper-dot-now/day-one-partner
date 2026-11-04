import { stripeConnections } from "@dop/db";
import { expect } from "vitest";
import { backgroundContext } from "./background-migrations.ts";
import type { TestApp } from "./harness.ts";
import { asUser } from "./programs.ts";

type Rows = Record<string, unknown>[];

/** A typical FirstPromoter account: one stepped campaign. */
export function firstpromoterSource(
  options: {
    recurring?: number;
    stats?: number;
    /** Added to the stepped campaign and its reward. */
    campaigns?: Rows;
    rewards?: Rows;
    promoters?: Rows;
    /** Referred sign-ups and customers. */
    referrals?: Rows;
    commissions?: Rows;
    payouts?: Rows;
    /** The commissions in each payout, by payout id. */
    payoutCommissions?: Record<string, Rows>;
  } = {},
): typeof fetch {
  const pages: Record<string, unknown[]> = {
    campaigns: [
      ...(options.campaigns ?? []),
      {
        id: 4210,
        name: "Gold Affiliates",
        landing_url: "https://merchant.example",
        visitor_cookie_life: 60,
        first_click_model: null,
        ref_token_param: "?deal",
        stats: { sales_count: options.stats ?? 127 },
        rewards_for_promoters: [
          { reward_id: 52817, apply_on: "all", product_ids: [] },
        ],
      },
    ],
    rewards: [
      ...(options.rewards ?? []),
      {
        id: 52817,
        name: "First sale 50% then recurring",
        promoter_reward_type: "sale",
        new_customers_only: false,
        duration: null,
        duration_in_months: null,
        schemas: [
          {
            unit: "cash",
            amount: 50,
            flat_amount: false,
            rules: [
              {
                type: "customer_sales_count",
                value: 1,
                operator: "or",
                condition: "less than or equal to",
                filter_by: null,
              },
            ],
          },
          {
            unit: "cash",
            amount: options.recurring ?? 30,
            flat_amount: false,
            rules: [],
          },
        ],
      },
    ],
    payouts: options.payouts ?? [],
    promoters: options.promoters ?? [
      {
        id: 1,
        email: "partner@firstpromoter.example",
        name: "Ada Partner",
        promoter_campaigns: [
          {
            id: 9,
            campaign_id: 4210,
            promoter_id: 1,
            state: "accepted",
            ref_token: "ada",
            campaign: { id: 4210, name: "Gold Affiliates" },
          },
        ],
      },
    ],
    referrals: options.referrals ?? [],
    commissions: options.commissions ?? [],
  };
  /** One page of everything, then nothing; no archived promoters. */
  const rowsFor = (url: URL, resource: string): unknown[] => {
    if ((url.searchParams.get("page") ?? "1") !== "1") return [];
    if (url.searchParams.get("filters[archived]") === "true") return [];
    const payoutId = url.searchParams.get("filters[payout_id]");
    if (payoutId) return options.payoutCommissions?.[payoutId] ?? [];
    return pages[resource] ?? [];
  };
  return (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/referral_links"))
      return Promise.resolve(Response.json([]));
    const resource = url.pathname.split("/").at(-1) ?? "";
    const rows = rowsFor(url, resource);
    return Promise.resolve(
      Response.json(resource === "promoters" ? { data: rows } : rows),
    );
  };
}

export async function firstpromoterContext(t: TestApp) {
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
      source: "firstpromoter",
      apiKey: "fp-test-key",
      accountId: "acct-fp",
    }),
  );
  expect(response.status).toBe(202);
  return { ...ctx, id };
}
