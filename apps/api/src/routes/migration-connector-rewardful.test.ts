import {
  affiliates,
  companyPayoutDetails,
  ledgerBalances,
  migrationConnectorRecords,
  migrationConnectors,
  payoutProfiles,
  referralCodes,
  user,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  confirmAttribution,
  connectorContext,
  driveConnector,
  rewardfulSource,
  status,
} from "../test/connector-source.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

/** Reads the account, confirms first click, switches and imports. */
async function importAccount(source: typeof fetch) {
  const ctx = await connectorContext(t);
  await driveConnector(t, ctx.id, source);
  await confirmAttribution(t, ctx, source);
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
    }),
  );
  expect(response.status).toBe(202);
  await driveConnector(t, ctx.id, source);
  return ctx;
}

it("shows first click, Rewardful's default, until the owner chooses otherwise", async () => {
  const ctx = await connectorContext(t);
  await driveConnector(t, ctx.id, rewardfulSource());
  const [campaign] = (await status(t, ctx)).programs;
  expect(campaign).toMatchObject({
    issues: [],
    rule: expect.objectContaining({ attribution: "first_click" }),
  });

  const chosen = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/terms`,
    asUser(ctx.cookie, "POST", {
      sourceProgramId: "campaign1",
      attribution: "last_click",
      confirmMatchingTerms: true,
    }),
  );
  expect(chosen.status).toBe(200);
  await driveConnector(t, ctx.id, rewardfulSource());
  const [confirmed] = (await status(t, ctx)).programs;
  expect(confirmed).toMatchObject({
    issues: [],
    rule: expect.objectContaining({ attribution: "last_click" }),
  });
});

it("keeps a capitalised link code working and the PayPal email the affiliate confirmed", async () => {
  await importAccount(
    rewardfulSource({ token: "AdaPartner", paypalEmail: "Ada@Pay.example" }),
  );
  const [affiliate] = await t.deps.db.select().from(affiliates);
  if (!affiliate) throw new Error("Expected imported affiliate");
  const codes = await t.deps.db
    .select({ code: referralCodes.code })
    .from(referralCodes)
    .where(eq(referralCodes.affiliateId, affiliate.id));
  expect(codes.map((c) => c.code)).toEqual(["adapartner"]);
  expect(await t.deps.db.select().from(companyPayoutDetails)).toEqual([
    expect.objectContaining({
      workspaceId: affiliate.workspaceId,
      userId: affiliate.userId,
      importedMethod: "paypal",
      importedEmail: "ada@pay.example",
      importedAccountName: "Ada Partner",
      sharedAt: null,
    }),
  ]);
  // Theirs only once they've entered it themselves.
  expect(await t.deps.db.select().from(payoutProfiles)).toEqual([]);
});

it("brings back payout details the company is missing when it imports again", async () => {
  const source = rewardfulSource({ paypalEmail: "ada@pay.example" });
  const ctx = await importAccount(source);
  await t.deps.db.delete(companyPayoutDetails);
  await t.deps.db
    .update(migrationConnectorRecords)
    .set({ processed: false })
    .where(eq(migrationConnectorRecords.kind, "promoter"));
  await t.deps.db
    .update(migrationConnectors)
    .set({ status: "switching", phase: "promoters", cursor: null });
  await driveConnector(t, ctx.id, source);
  expect(await t.deps.db.select().from(affiliates)).toHaveLength(1);
  expect(await t.deps.db.select().from(companyPayoutDetails)).toEqual([
    expect.objectContaining({ importedEmail: "ada@pay.example" }),
  ]);
});

it("never sets someone's own payout details, already on Day One Partner or not", async () => {
  await t.deps.db.insert(user).values({
    id: crypto.randomUUID(),
    email: "ada@connector.example",
    name: "Ada",
    emailVerified: true,
  });
  await importAccount(rewardfulSource({ paypalEmail: "ada@pay.example" }));
  expect(await t.deps.db.select().from(affiliates)).toHaveLength(1);
  expect(await t.deps.db.select().from(payoutProfiles)).toEqual([]);
});

it("imports a commission Rewardful hasn't made due yet as pending until its date, and holds one past it", async () => {
  const later = new Date(Date.now() + 10 * 86_400_000);
  const ctx = await importAccount(
    rewardfulSource({ pending: true, dueAt: later.toISOString() }),
  );
  const at = (now: Date) =>
    ledgerBalances(t.deps.db, {
      workspaceId: ctx.workspaceId,
      livemode: false,
      now,
    });
  expect((await at(new Date()))[0]).toMatchObject({
    pending: 12345n,
    due: 0n,
    held: 0n,
  });
  expect((await at(new Date(later.getTime() + 1000)))[0]).toMatchObject({
    pending: 0n,
    due: 12345n,
  });
});

it("holds a commission still pending at Rewardful after its due date, for review", async () => {
  const ctx = await importAccount(rewardfulSource({ pending: true }));
  const [balance] = await ledgerBalances(t.deps.db, {
    workspaceId: ctx.workspaceId,
    livemode: false,
    now: new Date(),
  });
  expect(balance).toMatchObject({ pending: 0n, due: 0n, held: 12345n });
});
