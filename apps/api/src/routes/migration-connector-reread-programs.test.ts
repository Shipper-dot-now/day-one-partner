import { affiliates, migrationConnectorRecords, programs, user } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { driveConnector, status } from "../test/connector-source.ts";
import {
  firstpromoterContext,
  firstpromoterSource,
} from "../test/firstpromoter-source.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

// Reading a switched import again must leave each source campaign with the
// program it was imported into, or nothing new can come across.

// Each test runs the whole import three times over: read, switch, read again.
vi.setConfig({ testTimeout: 20_000 });

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

const CAMPAIGN = 4210;
type Context = Awaited<ReturnType<typeof firstpromoterContext>>;

function promoter(id: number) {
  return {
    id,
    email: `partner-${id}@firstpromoter.example`,
    name: `Partner ${id}`,
    balances: { current_balance: { cash: 0 } },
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

const atSwitch = firstpromoterSource({ promoters: [promoter(1)] });
/** Later the campaign pays a different rate, and partner 2 has joined. */
const later = firstpromoterSource({
  promoters: [promoter(1), promoter(2)],
  recurring: 25,
});

async function switchNow(ctx: Context, source: typeof fetch) {
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
    }),
  );
  expect(response.status).toBe(202);
  return driveConnector(t, ctx.id, source);
}

async function readAgain(ctx: Context, source: typeof fetch) {
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/refresh`,
    asUser(ctx.cookie, "POST", {
      apiKey: "fp-key-again",
      accountId: "acct-fp",
    }),
  );
  expect(response.status).toBe(202);
  await driveConnector(t, ctx.id, source);
  return switchNow(ctx, source);
}

const campaign = (ctx: Context) =>
  and(
    eq(migrationConnectorRecords.connectorId, ctx.id),
    eq(migrationConnectorRecords.kind, "program"),
  );

/** The campaign's program, and who is in it, by email. */
async function imported(ctx: Context) {
  const [record] = await t.deps.db
    .select({
      destinationId: migrationConnectorRecords.destinationId,
      issues: migrationConnectorRecords.issues,
    })
    .from(migrationConnectorRecords)
    .where(campaign(ctx));
  const members = await t.deps.db
    .select({ email: user.email, programId: affiliates.programId })
    .from(affiliates)
    .innerJoin(user, eq(user.id, affiliates.userId));
  return {
    destinationId: record?.destinationId ?? null,
    issues: record?.issues,
    members: members.map((m) => m.email.split("@")[0]).sort(),
    programs: new Set(members.map((m) => m.programId)),
  };
}

async function switched() {
  const ctx = await firstpromoterContext(t);
  await driveConnector(t, ctx.id, atSwitch);
  await switchNow(ctx, atSwitch);
  const first = await imported(ctx);
  expect(first.members).toEqual(["partner-1"]);
  expect(first.destinationId).not.toBeNull();
  return { ctx, programId: first.destinationId };
}

it("keeps a campaign's program when the campaign reads differently later", async () => {
  const { ctx, programId } = await switched();
  await readAgain(ctx, later);
  const after = await imported(ctx);
  expect(after).toMatchObject({ destinationId: programId, issues: [] });
  expect(after.members).toEqual(["partner-1", "partner-2"]);
  expect([...after.programs]).toEqual([programId]);
});

it("gives a campaign that lost its program the one it was imported into", async () => {
  const { ctx, programId } = await switched();
  const before = await t.deps.db.select({ id: programs.id }).from(programs);
  // What an earlier read left behind: imported, but pointing nowhere.
  await t.deps.db
    .update(migrationConnectorRecords)
    .set({ destinationId: null, destinationFingerprint: null })
    .where(campaign(ctx));
  await readAgain(ctx, later);
  const after = await imported(ctx);
  expect(after).toMatchObject({ destinationId: programId, issues: [] });
  expect(after.members).toEqual(["partner-1", "partner-2"]);
  expect([...after.programs]).toEqual([programId]);
  // No second program was made for it.
  expect(await t.deps.db.select({ id: programs.id }).from(programs)).toEqual(
    before,
  );
});
