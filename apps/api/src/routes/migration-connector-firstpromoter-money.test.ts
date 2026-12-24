import {
  affiliates,
  ledgerEntries,
  migrationConnectorRecords,
  user,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { driveConnector, status } from "../test/connector-source.ts";
import {
  firstpromoterContext,
  firstpromoterSource,
} from "../test/firstpromoter-source.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

// A FirstPromoter account shaped like a real one: amounts in cents, one
// account currency, FirstPromoter's own unpaid balance on each promoter, and
// the next payout already scheduled.

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

const CAMPAIGN = 4210;
const REWARD = 52817;

function promoter(id: number, owed: number, rewardId = REWARD) {
  return {
    id,
    email: `partner-${id}@firstpromoter.example`,
    name: `Partner ${id}`,
    // All of it due: FirstPromoter's "Due" for the campaign is the lot.
    balances: owed
      ? {
          current_balance: { cash: owed },
          [`camp_${CAMPAIGN}_pending_balance`]: { cash: owed },
        }
      : {},
    promoter_campaigns: [
      {
        id: 100 + id,
        campaign_id: CAMPAIGN,
        promoter_id: id,
        state: "accepted",
        ref_token: `partner-${id}`,
        campaign: { id: CAMPAIGN, name: "Gold Affiliates" },
        rewards_for_promoters: [{ reward_id: rewardId }],
      },
    ],
  };
}

function commission(id: number, promoterId: number, amount: number) {
  return {
    id,
    status: "approved",
    is_paid: false,
    amount,
    unit: "cash",
    sale_amount: amount * 5,
    original_sale_amount: amount * 5,
    original_sale_currency: "USD",
    created_at: "2026-10-01T12:00:00Z",
    event_id: `in_${id}`,
    promoter_campaign: { campaign_id: CAMPAIGN, promoter_id: promoterId },
    referral: null,
  };
}

const account = firstpromoterSource({
  promoters: [
    promoter(1, 3580), // owed what its commission says
    promoter(2, 5000), // FirstPromoter says more than its commissions
    promoter(3, 4000), // a clawback nets 5000 down to 4000
    promoter(4, 2000), // its commission is in a payout being sent
    promoter(5, 0, 141902), // earns under another reward than the campaign
  ],
  commissions: [
    commission(11, 1, 3580),
    commission(12, 2, 3000),
    commission(13, 3, 5000),
    commission(14, 3, -1000),
    commission(15, 4, 2000),
  ],
  payouts: [
    // The next scheduled payout: nothing sent yet.
    { id: 81, status: "pending", promoter: { id: 1 }, campaign: { id: 4210 } },
    { id: 82, status: "processing", promoter: { id: 4 } },
  ],
  payoutCommissions: { "82": [{ id: 15 }] },
});

async function switchNow(
  ctx: Awaited<ReturnType<typeof firstpromoterContext>>,
) {
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
    }),
  );
  expect(response.status).toBe(202);
}

/** Opening balances by promoter email. */
async function openingBalances() {
  const rows = await t.deps.db
    .select({ email: user.email, amount: ledgerEntries.amount })
    .from(ledgerEntries)
    .innerJoin(affiliates, eq(affiliates.id, ledgerEntries.affiliateId))
    .innerJoin(user, eq(user.id, affiliates.userId))
    .where(eq(ledgerEntries.kind, "opening_balance"));
  return Object.fromEntries(rows.map((r) => [r.email, r.amount]));
}

async function issuesOf(kind: "commission" | "promoter", externalId: string) {
  const [row] = await t.deps.db
    .select({ issues: migrationConnectorRecords.issues })
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.kind, kind),
        eq(migrationConnectorRecords.externalId, externalId),
      ),
    );
  return row?.issues.join(" ") ?? "";
}

it("imports only the balances FirstPromoter's own figures confirm", async () => {
  const ctx = await firstpromoterContext(t);
  await driveConnector(t, ctx.id, account);
  await switchNow(ctx);
  await driveConnector(t, ctx.id, account);

  expect(await openingBalances()).toEqual({
    "partner-1@firstpromoter.example": 3580n,
    "partner-3@firstpromoter.example": 4000n,
  });
  expect(await issuesOf("commission", "12")).toContain(
    "reports a different unpaid balance",
  );
  expect(await issuesOf("commission", "15")).toContain("in-flight payout");
  expect(await issuesOf("promoter", "5")).toContain(
    "different FirstPromoter reward than their campaign",
  );
  const members = await t.deps.db
    .select({ email: user.email })
    .from(affiliates)
    .innerJoin(user, eq(user.id, affiliates.userId));
  expect(members.map((m) => m.email)).not.toContain(
    "partner-5@firstpromoter.example",
  );
});

it("asks the company to confirm a tier reward's terms instead of blocking it", async () => {
  const ctx = await firstpromoterContext(t);
  const name = "First month 50% then 20% recurring commission";
  await driveConnector(
    t,
    ctx.id,
    firstpromoterSource({
      campaigns: [
        {
          id: 7630,
          name: "Affiliates",
          landing_url: "https://merchant.example",
          visitor_cookie_life: 60,
          first_click_model: null,
          ref_token_param: "?deal",
          rewards_for_promoters: [
            {
              reward_id: 36642,
              apply_on: "all",
              product_ids: [],
              reward: { name, promoter_reward_type: "sale", tier_level: 1 },
            },
          ],
        },
      ],
      rewards: [
        {
          id: 36642,
          promoter_reward_type: "tier",
          new_customers_only: false,
          duration: null,
          duration_in_months: null,
          schemas: [
            {
              unit: "cash",
              amount: 30,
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
          ],
        },
      ],
    }),
  );
  const tier = (await status(t, ctx)).programs.find(
    (p) => p.name === "Affiliates",
  );
  expect(tier).toMatchObject({ rule: null, blockingReasons: [] });
  expect(tier?.issues.join(" ")).toContain(`"${name}" reward is a tier reward`);
});

it.each([false, true])(
  "flags an unsupported positive balance until reconciled, paid rows %s",
  async (paid) => {
    const ctx = await firstpromoterContext(t);
    const promoters = [promoter(1, 10000), promoter(2, 0)];
    const source = firstpromoterSource({
      promoters,
      commissions: paid ? [{ ...commission(11, 1, 10000), is_paid: true }] : [],
    });
    await driveConnector(t, ctx.id, source);
    const warning = {
      kind: "configuration",
      externalId: "balance:1",
      message: expect.stringContaining("different unpaid balance"),
    };
    expect((await status(t, ctx)).issues).toEqual([
      expect.objectContaining(warning),
    ]);
    await switchNow(ctx);
    await driveConnector(t, ctx.id, source);
    expect(await status(t, ctx)).toMatchObject({
      status: "attention",
      issueCount: 1,
      issues: [warning],
      counts: { importedPromoters: 2 },
    });
    expect(await openingBalances()).toEqual({});

    const fixed = firstpromoterSource({
      promoters,
      commissions: [commission(12, 1, 10000)],
    });
    const refresh = await t.app.request(
      `${ctx.base}/connectors/${ctx.id}/refresh`,
      asUser(ctx.cookie, "POST", { apiKey: "local", accountId: "acct-fp" }),
    );
    expect(refresh.status).toBe(202);
    await driveConnector(t, ctx.id, fixed);
    await switchNow(ctx);
    await driveConnector(t, ctx.id, fixed);
    expect(await status(t, ctx)).toMatchObject({
      status: "completed",
      issueCount: 0,
    });
    expect(await openingBalances()).toEqual({
      "partner-1@firstpromoter.example": 10000n,
    });
  },
);

it("requires review when an unsupported balance first appears at the switch", async () => {
  const ctx = await firstpromoterContext(t);
  await driveConnector(
    t,
    ctx.id,
    firstpromoterSource({ promoters: [promoter(1, 0)] }),
  );
  await switchNow(ctx);
  await driveConnector(
    t,
    ctx.id,
    firstpromoterSource({ promoters: [promoter(1, 10000)] }),
  );
  expect(await status(t, ctx)).toMatchObject({
    status: "ready",
    issueCount: 1,
  });
  expect(await openingBalances()).toEqual({});
});
