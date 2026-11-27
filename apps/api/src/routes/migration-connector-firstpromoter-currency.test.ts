import {
  affiliates,
  ledgerEntries,
  migrationConnectorRecords,
  user,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { driveConnector, status } from "../test/connector-source.ts";
import {
  firstpromoterContext,
  firstpromoterSource,
} from "../test/firstpromoter-source.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

// A euro FirstPromoter account that also sells in dollars. FirstPromoter
// converts those sales, and pays its rate of the converted amount: every
// commission is in euros, though the API never says so.

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

const CAMPAIGN = 4210;

function promoter(id: number, owed: number) {
  return {
    id,
    email: `partner-${id}@firstpromoter.example`,
    name: `Partner ${id}`,
    balances: {
      current_balance: { cash: owed },
      [`camp_${CAMPAIGN}_pending_balance`]: { cash: owed },
    },
    promoter_campaigns: [
      {
        id: 100 + id,
        campaign_id: CAMPAIGN,
        promoter_id: id,
        state: "accepted",
        ref_token: `partner-${id}`,
        campaign: { id: CAMPAIGN, name: "Gold Affiliates" },
        rewards_for_promoters: [{ reward_id: 52817 }],
      },
    ],
  };
}

type Sale = { amount: number; original: number; currency: string };

/** A 30% commission on a sale; `amount` is what FirstPromoter converted it to. */
function commission(id: number, promoterId: number, sale: Sale) {
  return {
    id,
    status: "approved",
    is_paid: false,
    amount: (sale.amount * 30) / 100,
    unit: "cash",
    sale_amount: sale.amount,
    original_sale_amount: sale.original,
    original_sale_currency: sale.currency,
    created_at: "2026-10-01T12:00:00Z",
    event_id: `in_${id}`,
    promoter_campaign: { campaign_id: CAMPAIGN, promoter_id: promoterId },
    referral: null,
  };
}

const euros: Sale = { amount: 10_000, original: 10_000, currency: "eur" };
/** $120 that FirstPromoter converted to €105. */
const dollars: Sale = { amount: 10_500, original: 12_000, currency: "usd" };

async function importAll(account: ReturnType<typeof firstpromoterSource>) {
  const ctx = await firstpromoterContext(t);
  await driveConnector(t, ctx.id, account);
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
    }),
  );
  expect(response.status).toBe(202);
  await driveConnector(t, ctx.id, account);
}

/** Opening balances by promoter email, with their currency. */
async function openingBalances() {
  const rows = await t.deps.db
    .select({
      email: user.email,
      amount: ledgerEntries.amount,
      currency: ledgerEntries.currency,
    })
    .from(ledgerEntries)
    .innerJoin(affiliates, eq(affiliates.id, ledgerEntries.affiliateId))
    .innerJoin(user, eq(user.id, affiliates.userId))
    .where(eq(ledgerEntries.kind, "opening_balance"));
  return Object.fromEntries(
    rows.map((r) => [r.email, `${r.amount} ${r.currency}`]),
  );
}

async function commissionIssues() {
  const rows = await t.deps.db
    .select({ issues: migrationConnectorRecords.issues })
    .from(migrationConnectorRecords)
    .where(eq(migrationConnectorRecords.kind, "commission"));
  return rows.flatMap((row) => row.issues).join(" ");
}

it("imports commissions on converted sales in the account's currency", async () => {
  await importAll(
    firstpromoterSource({
      // Partner 1 sold in euros and in dollars; partner 2 only in dollars.
      promoters: [promoter(1, 3000 + 3150), promoter(2, 3150)],
      commissions: [
        commission(11, 1, euros),
        commission(12, 1, dollars),
        commission(13, 2, dollars),
      ],
    }),
  );
  expect(await openingBalances()).toEqual({
    "partner-1@firstpromoter.example": "6150 EUR",
    "partner-2@firstpromoter.example": "3150 EUR",
  });
  expect(await commissionIssues()).toBe("");
});

it("brings FirstPromoter's review queue across held, not owed", async () => {
  const flagged = {
    ...commission(12, 1, dollars),
    status: "pending",
    fraud_check: "ad_source",
  };
  await importAll(
    firstpromoterSource({
      // Owed for the euro sale only: the flagged one awaits a decision.
      promoters: [promoter(1, 3000)],
      commissions: [commission(11, 1, euros), flagged],
    }),
  );
  const rows = await t.deps.db
    .select({
      amount: ledgerEntries.amount,
      currency: ledgerEntries.currency,
      key: ledgerEntries.idempotencyKey,
    })
    .from(ledgerEntries)
    .where(eq(ledgerEntries.kind, "opening_balance"));
  const held = rows.filter((row) => row.key.includes(":held"));
  const owed = rows.filter((row) => !row.key.includes(":held"));
  expect(owed.map((row) => `${row.amount} ${row.currency}`)).toEqual([
    "3000 EUR",
  ]);
  expect(held.map((row) => `${row.amount} ${row.currency}`)).toEqual([
    "3150 EUR",
  ]);
});

it("still needs FirstPromoter's own balance to agree", async () => {
  await importAll(
    firstpromoterSource({
      // FirstPromoter says partner 1 is owed more than these add up to.
      promoters: [promoter(1, 9999)],
      commissions: [commission(11, 1, euros), commission(12, 1, dollars)],
    }),
  );
  expect(await openingBalances()).toEqual({});
  expect(await commissionIssues()).toContain(
    "reports a different unpaid balance",
  );
});

it("assumes no currency when no sale shows the account's", async () => {
  await importAll(
    firstpromoterSource({
      promoters: [promoter(1, 3150)],
      commissions: [commission(11, 1, dollars)],
    }),
  );
  expect(await openingBalances()).toEqual({});
});

it("assumes no currency when unconverted sales disagree", async () => {
  const pounds: Sale = { amount: 10_000, original: 10_000, currency: "gbp" };
  await importAll(
    firstpromoterSource({
      promoters: [promoter(1, 3000 + 3150), promoter(2, 3000)],
      commissions: [
        commission(11, 1, euros),
        commission(12, 1, dollars),
        commission(13, 2, pounds),
      ],
    }),
  );
  // Partner 2's own sale names its currency; partner 1's converted one doesn't.
  expect(await openingBalances()).toEqual({
    "partner-2@firstpromoter.example": "3000 GBP",
  });
});
