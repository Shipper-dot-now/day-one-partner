import { ledgerBalances, ledgerEntries, migrationRecords } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { BalanceUpdatePreview } from "@dop/migrations/connectors";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import {
  confirmAttribution,
  connectorContext,
  driveConnector,
  rewardfulSource,
  status,
} from "../test/connector-source.ts";
import { goldPromoterAccount } from "../test/firstpromoter-gold-promoter.ts";
import { firstpromoterContext } from "../test/firstpromoter-source.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser, parsed } from "../test/programs.ts";

// Imports made before a dating rule existed: turned off while importing,
// then on again for the update, as after a deploy.
const dating = vi.hoisted(() => ({ off: false }));
vi.mock(
  "../../../../packages/migrations/src/connectors/rewardful-due.ts",
  async (original) => {
    const actual = await original<{
      dateRewardfulCommissions: (...args: unknown[]) => Promise<void>;
    }>();
    return {
      dateRewardfulCommissions: (...args: unknown[]) =>
        dating.off
          ? Promise.resolve()
          : actual.dateRewardfulCommissions(...args),
    };
  },
);
vi.mock(
  "../../../../packages/migrations/src/connectors/firstpromoter-due.ts",
  async (original) => {
    const actual = await original<{
      dateFirstpromoterCommissions: (...args: unknown[]) => Promise<void>;
    }>();
    return {
      dateFirstpromoterCommissions: (...args: unknown[]) =>
        dating.off
          ? Promise.resolve()
          : actual.dateFirstpromoterCommissions(...args),
    };
  },
);

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(async () => {
  dating.off = false;
  await resetDatabase(t.databaseUrl);
});
afterAll(() => t.close());

type Ctx = Awaited<ReturnType<typeof connectorContext>>;

/** Rewardful's API doesn't give attribution, so the owner confirms it. */
async function importOld(
  ctx: Ctx,
  source: typeof fetch,
  options = { confirmAttribution: true },
) {
  dating.off = true;
  await driveConnector(t, ctx.id, source);
  if (options.confirmAttribution) await confirmAttribution(t, ctx, source);
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
    }),
  );
  expect(response.status).toBe(202);
  await driveConnector(t, ctx.id, source);
  dating.off = false;
}

const updatePath = (ctx: Ctx) =>
  `${ctx.base}/connectors/${ctx.id}/balance-update`;
const preview = (ctx: Ctx) =>
  parsed(
    t.app.request(updatePath(ctx), asUser(ctx.cookie, "GET")),
    BalanceUpdatePreview,
  );
const apply = (ctx: Ctx, fingerprint: string) =>
  t.app.request(updatePath(ctx), asUser(ctx.cookie, "POST", { fingerprint }));
const balances = (ctx: Ctx, now = new Date()) =>
  ledgerBalances(t.deps.db, {
    workspaceId: ctx.workspaceId,
    livemode: false,
    now,
  });

it("moves a Rewardful commission imported as held to pending until its date, once", async () => {
  const later = new Date(Date.now() + 10 * 86_400_000);
  const ctx = await connectorContext(t);
  await importOld(
    ctx,
    rewardfulSource({ pending: true, dueAt: later.toISOString() }),
  );
  expect((await balances(ctx))[0]).toMatchObject({ held: 12345n, pending: 0n });

  const before = await preview(ctx);
  // Previewing writes nothing.
  expect(await t.deps.db.select().from(ledgerEntries)).toHaveLength(1);
  expect(before).toMatchObject({
    changes: [
      {
        before: { held: { amount: "12345" }, pending: { amount: "0" } },
        after: { held: { amount: "0" }, pending: { amount: "12345" } },
      },
    ],
    skipped: [],
  });
  const applied = await apply(ctx, before.fingerprint);
  expect(applied.status).toBe(200);
  expect(await applied.json()).toEqual({ updated: 1 });
  expect((await balances(ctx))[0]).toMatchObject({
    held: 0n,
    pending: 12345n,
    due: 0n,
  });
  expect(
    (await balances(ctx, new Date(later.getTime() + 1000)))[0],
  ).toMatchObject({ pending: 0n, due: 12345n });

  // Nothing left to change, and the old preview can't be applied again.
  expect((await preview(ctx)).changes).toEqual([]);
  expect((await apply(ctx, before.fingerprint)).status).toBe(409);
  // Reversing the replaced balance by hand doesn't reverse it twice.
  const [old] = await t.deps.db
    .select()
    .from(migrationRecords)
    .where(
      eq(migrationRecords.externalId, "connector:campaign1:promoter1:USD:held"),
    );
  const count = (await t.deps.db.select().from(ledgerEntries)).length;
  const reversed = await t.app.request(
    `${ctx.base}/balances/${old?.id}/reverse`,
    asUser(ctx.cookie, "POST", { reason: "Settled at source" }),
  );
  expect(reversed.status).toBe(200);
  expect(await t.deps.db.select().from(ledgerEntries)).toHaveLength(count);
});

it("leaves an affiliate whose held balance was released by hand", async () => {
  const ctx = await connectorContext(t);
  await importOld(
    ctx,
    rewardfulSource({
      pending: true,
      dueAt: new Date(Date.now() + 86_400_000).toISOString(),
    }),
  );
  const [record] = await t.deps.db
    .select()
    .from(migrationRecords)
    .where(eq(migrationRecords.kind, "balance"));
  const released = await t.app.request(
    `${ctx.base}/balances/${record?.id}/release`,
    asUser(ctx.cookie, "POST", {
      reason: "Checked at Rewardful",
      confirmPayable: true,
    }),
  );
  expect(released.status).toBe(200);
  const { changes, skipped } = await preview(ctx);
  expect(changes).toEqual([]);
  expect(skipped).toMatchObject([{ reason: "released" }]);
});

it("brings a FirstPromoter import made before due figures were used down to what was due", async () => {
  const ctx = await firstpromoterContext(t);
  await importOld(ctx, goldPromoterAccount(30_930), {
    confirmAttribution: false,
  });
  expect((await balances(ctx))[0]).toMatchObject({ due: 33_900n });

  const update = await preview(ctx);
  expect(update.changes).toMatchObject([
    {
      before: { owed: { amount: "33900" }, pending: { amount: "0" } },
      after: { owed: { amount: "30930" }, pending: { amount: "2970" } },
    },
  ]);
  expect((await apply(ctx, update.fingerprint)).status).toBe(200);
  expect((await balances(ctx))[0]).toMatchObject({
    due: 30_930n,
    pending: 2_970n,
    held: 0n,
  });
  expect((await preview(ctx)).changes).toEqual([]);
});
