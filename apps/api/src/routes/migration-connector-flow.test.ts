import {
  affiliates,
  importedCustomers,
  ledgerEntries,
  migrationConnectorRecords,
  migrationConnectors,
  migrationPayoutHold,
  payoutProfiles,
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
import {
  createTestApp,
  createWorkspace,
  type TestApp,
} from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

async function connect() {
  const ctx = await connectorContext(t);
  await driveConnector(t, ctx.id, rewardfulSource());
  await confirmAttribution(t, ctx, rewardfulSource());
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
    }),
  );
  expect(response.status).toBe(202);
  await driveConnector(t, ctx.id, rewardfulSource());
  return ctx;
}

it("imports with one click and holds payouts until a persisted source-stop confirmation", async () => {
  const ctx = await connect();
  const scope = { workspaceId: ctx.workspaceId, livemode: false };
  const result = await status(t, ctx);
  expect(result.sourceStoppedAt).toBeNull();
  expect(result.status).toBe("completed");
  expect(await migrationPayoutHold(t.deps.db, scope)).toBe(true);
  expect(
    await migrationPayoutHold(t.deps.db, { ...scope, livemode: true }),
  ).toBe(false);
  const [affiliate] = await t.deps.db.select().from(affiliates);
  if (!affiliate) throw new Error("Expected imported affiliate");
  await t.deps.db.insert(payoutProfiles).values({
    userId: affiliate.userId,
    method: "paypal",
    email: "pay@example.test",
    accountName: "Partner",
  });
  const base = `/v1/workspaces/${ctx.workspaceId}/payout-batches`;
  const held = await t.app.request(base, asUser(ctx.cookie, "POST"));
  expect(held.status).toBe(409);
  expect(await held.json()).toEqual({ error: "migration_payout_hold" });
  const endpoint = `${ctx.base}/connectors/${ctx.id}/source-stopped`;
  const [original] = await t.deps.db.select().from(migrationConnectors);
  if (!original) throw new Error("Expected connector");
  const olderId = crypto.randomUUID();
  await t.deps.db.insert(migrationConnectors).values({
    ...original,
    id: olderId,
    status: "failed",
    dismissedAt: new Date(),
  });
  const confirmed = await t.app.request(
    endpoint,
    asUser(ctx.cookie, "POST", { confirmed: true }),
  );
  expect(confirmed.status).toBe(200);
  const saved = await status(t, ctx);
  expect(saved.sourceStoppedAt).not.toBeNull();
  expect(
    (
      await t.deps.db
        .select()
        .from(migrationConnectors)
        .where(eq(migrationConnectors.id, olderId))
    )[0]?.sourceStoppedAt,
  ).not.toBeNull();
  await t.app.request(
    endpoint,
    asUser(ctx.cookie, "POST", { confirmed: true }),
  );
  expect((await status(t, ctx)).sourceStoppedAt).toBe(saved.sourceStoppedAt);
  expect(await migrationPayoutHold(t.deps.db, scope)).toBe(false);
  const payable = await t.app.request(base, asUser(ctx.cookie, "POST"));
  expect(payable.status).toBe(201);
});

it("holds existing payout batches and cannot bypass another hidden import's hold", async () => {
  const ctx = await connect();
  const [item] = await t.deps.db.select().from(migrationConnectors);
  if (!item) throw new Error("Expected connector");
  await t.deps.db.insert(migrationConnectors).values({
    ...item,
    id: crypto.randomUUID(),
    sourceAccount: "another",
    status: "completed",
    dismissedAt: new Date(),
  });
  await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/source-stopped`,
    asUser(ctx.cookie, "POST", { confirmed: true }),
  );
  expect(
    await migrationPayoutHold(t.deps.db, {
      workspaceId: ctx.workspaceId,
      livemode: false,
    }),
  ).toBe(true);
  const { payoutBatches, payouts } = await import("@dop/db");
  const [affiliate] = await t.deps.db.select().from(affiliates);
  if (!affiliate) throw new Error("Expected affiliate");
  const [batch] = await t.deps.db
    .insert(payoutBatches)
    .values({ workspaceId: ctx.workspaceId, livemode: false })
    .returning();
  if (!batch) throw new Error("Expected batch");
  await t.deps.db.insert(payouts).values({
    workspaceId: ctx.workspaceId,
    batchId: batch.id,
    affiliateId: affiliate.id,
    livemode: false,
    amount: 12345n,
    currency: "USD",
    method: "paypal",
    recipientEmail: "pay@example.test",
    recipientName: "Partner",
  });
  const response = await t.app.request(
    `/v1/workspaces/${ctx.workspaceId}/payout-batches/${batch.id}/paid`,
    asUser(ctx.cookie, "POST", {}),
  );
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "migration_payout_hold" });
  expect(
    (await t.deps.db.select().from(ledgerEntries)).every(
      (r) => r.kind !== "payout",
    ),
  ).toBe(true);
});

it("requires explicit confirmation and a finished import before clearing the hold", async () => {
  const ctx = await connectorContext(t);
  const endpoint = `${ctx.base}/connectors/${ctx.id}/source-stopped`;
  expect(
    (
      await t.app.request(
        endpoint,
        asUser(ctx.cookie, "POST", { confirmed: true }),
      )
    ).status,
  ).toBe(409);
  expect(
    (
      await t.app.request(
        endpoint,
        asUser(ctx.cookie, "POST", { confirmed: false }),
      )
    ).status,
  ).toBe(400);
  const [row] = await t.deps.db
    .select()
    .from(migrationConnectors)
    .where(eq(migrationConnectors.id, ctx.id));
  expect(row?.sourceStoppedAt).toBeNull();
  const other = await createWorkspace(
    t.app,
    ctx.cookie,
    `other-${crypto.randomUUID()}`,
  );
  const crossTenant = await t.app.request(
    `/v1/workspaces/${other}/migrations/connectors/${ctx.id}/source-stopped`,
    asUser(ctx.cookie, "POST", { confirmed: true }),
  );
  expect(crossTenant.status).toBe(404);
});

it("never treats the legacy pre-switch flag as the final payout confirmation", async () => {
  const ctx = await connectorContext(t);
  await driveConnector(t, ctx.id, rewardfulSource());
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
      confirmSourceStopped: true,
    }),
  );
  expect(response.status).toBe(202);
  expect((await status(t, ctx)).sourceStoppedAt).toBeNull();
  expect(
    await migrationPayoutHold(t.deps.db, {
      workspaceId: ctx.workspaceId,
      livemode: false,
    }),
  ).toBe(true);
});

it("preserves unsupported source records without inventing a program or money", async () => {
  const ctx = await connectorContext(t);
  const source = rewardfulSource({ customer: true, campaignPaymentLimit: 2 });
  await driveConnector(t, ctx.id, source);
  const preview = await status(t, ctx);
  expect(preview.recentAffiliates[0]?.name).toBe("Ada Partner");
  expect(preview.recentAffiliates[0]?.customers).toBe(1);
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", { fingerprint: preview.fingerprint }),
  );
  expect(response.status).toBe(202);
  await driveConnector(t, ctx.id, source);
  const result = await status(t, ctx);
  expect(result.status).toBe("attention");
  expect(result.counts.importedCustomers).toBe(0);
  expect(result.counts.importedPromoters).toBe(0);
  expect(await t.deps.db.select().from(ledgerEntries)).toHaveLength(0);
  expect(await t.deps.db.select().from(importedCustomers)).toHaveLength(0);
  expect(await t.deps.db.select().from(affiliates)).toHaveLength(0);
  const records = await t.deps.db
    .select()
    .from(migrationConnectorRecords)
    .where(eq(migrationConnectorRecords.connectorId, ctx.id));
  expect(records.some((row) => row.kind === "customer")).toBe(true);
});
