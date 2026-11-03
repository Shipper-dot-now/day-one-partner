import {
  affiliates,
  importedCustomers,
  ledgerBalances,
  ledgerEntries,
  migrationConnectors,
  migrationRecords,
  payables,
  stripeConnections,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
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
async function confirmTerms(ctx: Awaited<ReturnType<typeof connectorContext>>) {
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/terms`,
    asUser(ctx.cookie, "POST", {
      sourceProgramId: "campaign1",
      attribution: "first_click",
      confirmMatchingTerms: true,
    }),
  );
  expect(response.status).toBe(200);
  await driveConnector(t, ctx.id, rewardfulSource());
}
async function approve(ctx: Awaited<ReturnType<typeof connectorContext>>) {
  const preview = await status(t, ctx);
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: preview.fingerprint,
      confirmSourceStopped: true,
    }),
  );
  expect(response.status).toBe(202);
}
it("discovers without financial writes, copies confirmed terms and imports exact balances once", async () => {
  const ctx = await connectorContext(t);
  await driveConnector(
    t,
    ctx.id,
    rewardfulSource({ customer: true, paid: true }),
  );
  expect((await status(t, ctx)).totals).toEqual([
    { currency: "USD", amount: "12345", held: "0" },
  ]);
  expect(await t.deps.db.select().from(ledgerEntries)).toEqual([]);
  await confirmTerms(ctx);
  await approve(ctx);
  await driveConnector(
    t,
    ctx.id,
    rewardfulSource({ customer: true, paid: true }),
  );
  const result = await status(t, ctx);
  expect(result.status).toBe("attention");
  expect(await t.deps.db.select().from(affiliates)).toHaveLength(1);
  expect(await t.deps.db.select().from(importedCustomers)).toHaveLength(1);
  expect(
    (await t.deps.db.select().from(ledgerEntries)).map((r) => r.amount),
  ).toEqual([12345n]);
  expect(
    result.issues.some((i) => i.message.includes("Stripe customer ID")),
  ).toBe(true);
  expect(
    (await t.deps.db.select().from(migrationConnectors))[0]
      ?.encryptedCredentials,
  ).toBeNull();
  await driveConnector(
    t,
    ctx.id,
    rewardfulSource({ customer: true, paid: true }),
  );
  expect(await t.deps.db.select().from(ledgerEntries)).toHaveLength(1);
});
it("requires renewed approval when the final source balance changes", async () => {
  const ctx = await connectorContext(t);
  await driveConnector(t, ctx.id, rewardfulSource());
  await confirmTerms(ctx);
  await approve(ctx);
  await driveConnector(t, ctx.id, rewardfulSource({ amount: 23456 }));
  expect((await status(t, ctx)).status).toBe("ready");
  expect(await t.deps.db.select().from(ledgerEntries)).toEqual([]);
  expect(await t.deps.db.select().from(affiliates)).toEqual([]);
});
it("does not turn a commission in an in-flight payout into a payable balance", async () => {
  const ctx = await connectorContext(t);
  await driveConnector(t, ctx.id, rewardfulSource({ payout: true }));
  expect((await status(t, ctx)).totals[0]?.amount).toBe("0");
  await confirmTerms(ctx);
  await approve(ctx);
  await driveConnector(t, ctx.id, rewardfulSource({ payout: true }));
  expect(await t.deps.db.select().from(ledgerEntries)).toEqual([]);
  expect((await status(t, ctx)).status).toBe("attention");
});
it("enforces approval fingerprint and tenant isolation without a pre-switch checkbox", async () => {
  const ctx = await connectorContext(t);
  await driveConnector(t, ctx.id, rewardfulSource());
  const wrong = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: "stale",
      confirmSourceStopped: true,
    }),
  );
  expect(wrong.status).toBe(409);
  const missing = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
    }),
  );
  expect(missing.status).toBe(202);
  expect((await status(t, ctx)).sourceStoppedAt).toBeNull();
  const otherWorkspace = await createWorkspace(
    t.app,
    ctx.cookie,
    "other-connector-workspace",
  );
  expect(
    (
      await t.app.request(
        `/v1/workspaces/${otherWorkspace}/migrations/connectors/${ctx.id}`,
        asUser(ctx.cookie, "GET"),
      )
    ).status,
  ).toBe(404);
  const [stored] = await t.deps.db
    .select()
    .from(migrationConnectors)
    .where(eq(migrationConnectors.id, ctx.id));
  expect(stored?.cutoverAt).not.toBeNull();
});

it("preserves pending liabilities as held money and reverses them without making funds payable", async () => {
  const ctx = await connectorContext(t);
  await driveConnector(t, ctx.id, rewardfulSource({ pending: true }));
  await confirmTerms(ctx);
  await approve(ctx);
  await driveConnector(t, ctx.id, rewardfulSource({ pending: true }));
  const balances = await ledgerBalances(t.deps.db, {
    workspaceId: ctx.workspaceId,
    livemode: false,
    now: new Date(),
  });
  expect(balances[0]).toMatchObject({ held: 12345n, due: 0n });
  expect(
    await payables(t.deps.db, {
      workspaceId: ctx.workspaceId,
      livemode: false,
      now: new Date(),
    }),
  ).toEqual([]);
  const [record] = await t.deps.db
    .select()
    .from(migrationRecords)
    .where(eq(migrationRecords.kind, "balance"));
  const response = await t.app.request(
    `${ctx.base}/balances/${record?.id}/reverse`,
    asUser(ctx.cookie, "POST", { reason: "Pending balance settled elsewhere" }),
  );
  expect(response.status).toBe(200);
  expect(
    (
      await ledgerBalances(t.deps.db, {
        workspaceId: ctx.workspaceId,
        livemode: false,
        now: new Date(),
      })
    )[0],
  ).toMatchObject({ held: 0n, due: 0n });
  expect(await t.deps.db.select().from(ledgerEntries)).toHaveLength(2);
});

it("pins the original Stripe account when a connection is replaced", async () => {
  const ctx = await connectorContext(t);
  await driveConnector(t, ctx.id, rewardfulSource());
  await confirmTerms(ctx);
  await t.deps.db
    .update(stripeConnections)
    .set({ stripeAccountId: "acct_replaced" })
    .where(eq(stripeConnections.workspaceId, ctx.workspaceId));
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
      confirmSourceStopped: true,
    }),
  );
  expect(response.status).toBe(409);
  expect(await t.deps.db.select().from(ledgerEntries)).toEqual([]);
});
it("releases held opening balances once and reverses the released amount without restoring held money", async () => {
  const ctx = await connectorContext(t);
  await driveConnector(t, ctx.id, rewardfulSource({ pending: true }));
  await confirmTerms(ctx);
  await approve(ctx);
  await driveConnector(t, ctx.id, rewardfulSource({ pending: true }));
  const [record] = await t.deps.db
    .select()
    .from(migrationRecords)
    .where(eq(migrationRecords.kind, "balance"));
  const path = `${ctx.base}/balances/${record?.id}`;
  const missing = await t.app.request(
    `${path}/release`,
    asUser(ctx.cookie, "POST", { reason: "Source reconciled" }),
  );
  expect(missing.status).toBe(400);
  for (let n = 0; n < 2; n++)
    expect(
      (
        await t.app.request(
          `${path}/release`,
          asUser(ctx.cookie, "POST", {
            reason: "Source reconciled; payout stopped",
            confirmPayable: true,
          }),
        )
      ).status,
    ).toBe(200);
  expect(await t.deps.db.select().from(ledgerEntries)).toHaveLength(3);
  const read = () =>
    ledgerBalances(t.deps.db, {
      workspaceId: ctx.workspaceId,
      livemode: false,
      now: new Date(),
    });
  expect((await read())[0]).toMatchObject({ held: 0n, due: 12345n });
  expect(
    (
      await t.app.request(
        `${path}/reverse`,
        asUser(ctx.cookie, "POST", { reason: "Settled at source" }),
      )
    ).status,
  ).toBe(200);
  expect((await read())[0]).toMatchObject({ held: 0n, due: 0n });
  expect(
    (
      await t.app.request(
        `${path}/release`,
        asUser(ctx.cookie, "POST", { reason: "Retry", confirmPayable: true }),
      )
    ).status,
  ).toBe(409);
  expect(await t.deps.db.select().from(ledgerEntries)).toHaveLength(4);
});
