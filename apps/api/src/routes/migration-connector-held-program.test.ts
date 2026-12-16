import {
  affiliates,
  importedCustomers,
  ledgerBalances,
  migrationConnectorRecords,
  referralCodes,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import {
  connectorContext,
  driveConnector,
  rewardfulSource,
  status,
} from "../test/connector-source.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

// A campaign held at the switch (its terms needed a person) can still be
// imported after it, from what the import saved, once the old tool can no
// longer be read.

vi.setConfig({ testTimeout: 20_000 });

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

/**
 * A cap of 6 commissions with no month limit is one no program here can
 * express, so the campaign comes across with no terms, held for a person.
 */
const source = rewardfulSource({
  campaignPaymentLimit: 6,
  customer: true,
  paid: true,
});

/** The old tool after it was cancelled: any read of it fails the test. */
const cancelled: typeof fetch = () => {
  throw new Error("The source was read after it was cancelled");
};

type Context = Awaited<ReturnType<typeof connectorContext>>;

/** Read, switched with the campaign still held, and finished. */
async function switchedWithHeldCampaign() {
  const ctx = await connectorContext(t);
  await driveConnector(t, ctx.id, source);
  const [campaign] = (await status(t, ctx)).programs;
  expect(campaign).toMatchObject({ destinationProgramId: null, rule: null });
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
    }),
  );
  expect(response.status).toBe(202);
  await driveConnector(t, ctx.id, source);
  expect((await status(t, ctx)).status).toBe("attention");
  expect(await t.deps.db.select().from(affiliates)).toEqual([]);
  return ctx;
}

const confirm = (ctx: Context, destinationProgramId: string) =>
  t.app.request(
    `${ctx.base}/connectors/${ctx.id}/programs`,
    asUser(ctx.cookie, "POST", {
      sourceProgramId: "campaign1",
      destinationProgramId,
      confirmMatchingTerms: true,
    }),
  );

const held = (ctx: Context) =>
  t.deps.db
    .select({
      kind: migrationConnectorRecords.kind,
      issues: migrationConnectorRecords.issues,
    })
    .from(migrationConnectorRecords)
    .where(
      and(
        eq(migrationConnectorRecords.connectorId, ctx.id),
        eq(migrationConnectorRecords.programKey, "campaign1"),
      ),
    );

it("imports a held campaign's affiliate, code and customer after the switch, without reading the source", async () => {
  const ctx = await switchedWithHeldCampaign();
  expect((await confirm(ctx, ctx.configuration.programId)).status).toBe(200);
  await driveConnector(t, ctx.id, cancelled);

  const [affiliate] = await t.deps.db.select().from(affiliates);
  expect(affiliate).toMatchObject({
    programId: ctx.configuration.programId,
    status: "approved",
  });
  if (!affiliate) throw new Error("Expected the affiliate");
  const codes = await t.deps.db
    .select({ code: referralCodes.code })
    .from(referralCodes)
    .where(eq(referralCodes.affiliateId, affiliate.id));
  expect(codes.map((c) => c.code)).toEqual(["ada-source"]);
  expect(await t.deps.db.select().from(importedCustomers)).toHaveLength(1);
  // Its unpaid commission, set aside at the switch, is owed here now.
  const [balance] = await ledgerBalances(t.deps.db, {
    workspaceId: ctx.workspaceId,
    livemode: false,
    now: new Date(),
  });
  expect(balance).toMatchObject({ due: 12345n });
  // Nothing about this campaign is left waiting for a program.
  for (const record of await held(ctx))
    expect(record.issues.join(" ")).not.toMatch(
      /program and cutover|destination program/,
    );
});

it("can be confirmed only once", async () => {
  const ctx = await switchedWithHeldCampaign();
  await confirm(ctx, ctx.configuration.programId);
  await driveConnector(t, ctx.id, cancelled);
  const again = await confirm(ctx, ctx.configuration.programId);
  expect(again.status).toBe(409);
  expect(await again.text()).toContain("already imported");
});

it("is refused once the old tool's payouts are confirmed off", async () => {
  const ctx = await switchedWithHeldCampaign();
  const stopped = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/source-stopped`,
    asUser(ctx.cookie, "POST", { confirmed: true }),
  );
  expect(stopped.status).toBeLessThan(300);
  const response = await confirm(ctx, ctx.configuration.programId);
  expect(response.status).toBe(409);
  expect(await response.text()).toContain("confirmed off");
  expect(await t.deps.db.select().from(affiliates)).toEqual([]);
});
