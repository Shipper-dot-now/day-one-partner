import {
  affiliateCommissionRules,
  affiliates,
  migrationConnectorRecords,
  programs,
  user,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { importPromoter } from "../migrations/promoters.ts";
import { ProgramJson } from "../programs/json.ts";
import { driveConnector, status } from "../test/connector-source.ts";
import {
  firstpromoterContext,
  firstpromoterSource,
} from "../test/firstpromoter-source.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser, newProgram, parsed } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

const CAMPAIGN = 4210;
const CAMPAIGN_REWARD = 52817;
const VIP_REWARD = 36700;

function promoter(id: number, rewardIds: number[]) {
  return {
    id,
    email: `partner-${id}@firstpromoter.example`,
    name: `Partner ${id}`,
    promoter_campaigns: [
      {
        id: 100 + id,
        campaign_id: CAMPAIGN,
        promoter_id: id,
        state: "accepted",
        ref_token: `partner-${id}`,
        campaign: { id: CAMPAIGN, name: "Gold Affiliates" },
        rewards_for_promoters: rewardIds.map((reward_id) => ({ reward_id })),
      },
    ],
  };
}

const account = firstpromoterSource({
  rewards: [
    {
      id: VIP_REWARD,
      name: "VIP 40% for a year",
      promoter_reward_type: "sale",
      new_customers_only: false,
      duration: null,
      duration_in_months: 12,
      schemas: [{ unit: "cash", amount: 40, flat_amount: false, rules: [] }],
    },
  ],
  promoters: [
    promoter(1, [CAMPAIGN_REWARD]), // the campaign's own reward
    promoter(2, [VIP_REWARD]), // one other reward we can copy
    promoter(3, [99_999]), // a reward FirstPromoter didn't list
    promoter(4, [CAMPAIGN_REWARD, VIP_REWARD]), // two rewards at once
  ],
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

/** Each imported affiliate's custom rate (or null), by email. */
async function ratesByEmail() {
  const rows = await t.deps.db
    .select({ email: user.email, rate: affiliateCommissionRules })
    .from(affiliates)
    .innerJoin(user, eq(user.id, affiliates.userId))
    .leftJoin(
      affiliateCommissionRules,
      eq(affiliateCommissionRules.affiliateId, affiliates.id),
    );
  return Object.fromEntries(rows.map((row) => [row.email, row.rate]));
}

async function issuesOf(promoterId: string) {
  const [row] = await t.deps.db
    .select({ issues: migrationConnectorRecords.issues })
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.kind, "promoter"),
        eq(migrationConnectorRecords.externalId, promoterId),
      ),
    );
  return row?.issues.join(" ") ?? "";
}

it("imports a promoter on another FirstPromoter reward at that reward, as their custom rate", async () => {
  const ctx = await firstpromoterContext(t);
  await driveConnector(t, ctx.id, account);
  expect(await issuesOf("2")).toBe("");
  await switchNow(ctx);
  await driveConnector(t, ctx.id, account);

  const rates = await ratesByEmail();
  expect(Object.keys(rates).sort()).toEqual([
    "partner-1@firstpromoter.example",
    "partner-2@firstpromoter.example",
  ]);
  expect(rates["partner-1@firstpromoter.example"]).toBeNull();
  expect(rates["partner-2@firstpromoter.example"]).toMatchObject({
    workspaceId: ctx.workspaceId,
    commissionType: "percentage",
    commissionBasisPoints: 4_000,
    commissionDuration: "months",
    commissionMonths: 12,
    commissionInitialBasisPoints: null,
    updatedByUserId: null,
  });
  // The campaign's program keeps its own stepped rule.
  const [program] = await t.deps.db
    .select()
    .from(programs)
    .where(eq(programs.name, "Gold Affiliates"));
  expect(program).toMatchObject({
    commissionBasisPoints: 3_000,
    commissionInitialBasisPoints: 5_000,
  });
  for (const unrepresentable of ["3", "4"])
    expect(await issuesOf(unrepresentable)).toContain(
      "can't be copied as a custom rate",
    );
});

it("returns to the summary when a promoter's own reward changes before the switch", async () => {
  const ctx = await firstpromoterContext(t);
  await driveConnector(t, ctx.id, account);
  await switchNow(ctx);
  await driveConnector(
    t,
    ctx.id,
    firstpromoterSource({
      rewards: [
        {
          id: VIP_REWARD,
          promoter_reward_type: "sale",
          new_customers_only: false,
          duration: null,
          duration_in_months: 12,
          schemas: [
            { unit: "cash", amount: 45, flat_amount: false, rules: [] },
          ],
        },
      ],
      promoters: [promoter(2, [VIP_REWARD])],
    }),
  );
  const result = await status(t, ctx);
  expect(result.status).toBe("ready");
  expect(result.error).toContain("Reward terms or unpaid balances changed");
  expect(await t.deps.db.select().from(affiliateCommissionRules)).toEqual([]);
});

it("never replaces a custom rate the company changed or removed since the import", async () => {
  // A program of the company's own to import into.
  const ctx = await firstpromoterContext(t);
  const program = await parsed(
    t.app.request(
      `/v1/workspaces/${ctx.workspaceId}/programs`,
      asUser(ctx.cookie, "POST", newProgram()),
    ),
    ProgramJson,
  );
  const importCtx = {
    tx: t.deps.db,
    workspaceId: ctx.workspaceId,
    input: {
      source: "firstpromoter" as const,
      sourceAccount: "acct-fp",
      programId: program.id,
      livemode: false,
      cutoverAt: "2026-10-01T00:00:00Z",
      promoters: [],
      customers: [],
      balances: [],
    },
  };
  const row = {
    id: "fp-2",
    email: "partner-2@firstpromoter.example",
    name: "Partner 2",
    status: "approved" as const,
    codes: ["partner-2"],
    links: [],
  };
  const commission = {
    commissionType: "percentage" as const,
    commissionBasisPoints: 4_000,
    commissionAmount: null,
    commissionCurrency: null,
    commissionDuration: "lifetime" as const,
    commissionMonths: null,
    commissionInitialBasisPoints: null,
    commissionInitialPayments: null,
  };
  expect(await importPromoter(importCtx, row, { commission })).toBe(true);
  const [affiliate] = await t.deps.db.select().from(affiliates);
  const rate = `/v1/workspaces/${ctx.workspaceId}/affiliates/${affiliate?.id}/commission`;
  const changed = await t.app.request(
    rate,
    asUser(ctx.cookie, "PUT", {
      reward: { type: "percentage", basisPoints: 2_500 },
      duration: { type: "lifetime" },
    }),
  );
  expect(changed.status).toBe(200);

  // Importing the same promoter again, or them under another source ID.
  expect(await importPromoter(importCtx, row, { commission })).toBe(false);
  await importPromoter(
    importCtx,
    { ...row, id: "fp-2-again", codes: ["partner-2b"] },
    { commission },
  );
  const rates = await t.deps.db.select().from(affiliateCommissionRules);
  expect(rates.map((r) => r.commissionBasisPoints)).toEqual([2_500]);

  const removed = await t.app.request(rate, asUser(ctx.cookie, "DELETE"));
  expect(removed.status).toBe(204);
  expect(await importPromoter(importCtx, row, { commission })).toBe(false);
  expect(await t.deps.db.select().from(affiliateCommissionRules)).toEqual([]);
});
