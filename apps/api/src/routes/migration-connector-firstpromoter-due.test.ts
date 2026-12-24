import {
  affiliates,
  ledgerEntries,
  migrationConnectorRecords,
  programs,
  user,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { BalanceUpdatePreview } from "@dop/migrations/connectors";
import { z } from "@hono/zod-openapi";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { OpeningBalanceJson } from "../commissions/opening-balances.ts";
import { driveConnector, status } from "../test/connector-source.ts";
import {
  DAY_MS,
  goldPromoterAccount,
} from "../test/firstpromoter-gold-promoter.ts";
import { firstpromoterContext } from "../test/firstpromoter-source.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser, parsed } from "../test/programs.ts";

// One promoter, as FirstPromoter reported them: $339.00 unpaid in the Gold
// campaign, of which $309.30 is "Due" and the newest $29.70 still in
// FirstPromoter's hold period. Only what's due is owed now; the rest comes
// across pending until its own hold period ends here.

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

async function switchWith(source: typeof fetch) {
  const ctx = await firstpromoterContext(t);
  await driveConnector(t, ctx.id, source);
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

const entries = () =>
  t.deps.db
    .select({
      amount: ledgerEntries.amount,
      held: ledgerEntries.openingBalanceHeld,
      dueAt: ledgerEntries.openingBalanceDueAt,
    })
    .from(ledgerEntries)
    .innerJoin(affiliates, eq(affiliates.id, ledgerEntries.affiliateId))
    .innerJoin(user, eq(user.id, affiliates.userId))
    .where(eq(ledgerEntries.kind, "opening_balance"))
    .orderBy(asc(ledgerEntries.amount));

it("owes now only what FirstPromoter says is due; the newest is pending until its hold ends", async () => {
  const ctx = await switchWith(goldPromoterAccount(30_930));
  const [program] = await t.deps.db
    .select({ holdDays: programs.holdDays })
    .from(programs)
    .where(eq(programs.name, "Gold Affiliates"));
  const [pending, owed] = await entries();
  expect(owed).toMatchObject({ amount: 30_930n, held: false, dueAt: null });
  expect(pending).toMatchObject({ amount: 2_970n, held: false });
  // One hold period after FirstPromoter recorded it, two days ago.
  const expected = Date.now() + ((program?.holdDays ?? 0) - 2) * DAY_MS;
  expect(Math.abs((pending?.dueAt?.getTime() ?? 0) - expected)).toBeLessThan(
    60_000,
  );

  const { balances } = await parsed(
    t.app.request(
      `/v1/workspaces/${ctx.workspaceId}/commissions/opening-balances`,
      asUser(ctx.cookie, "GET"),
    ),
    z.object({ balances: z.array(OpeningBalanceJson) }),
  );
  expect(balances).toMatchObject([
    {
      owed: { amount: "30930", currency: "USD" },
      pending: { amount: "2970", currency: "USD" },
      held: { amount: "0", currency: "USD" },
    },
  ]);
});

it("owes nothing early when the commissions don't add up to FirstPromoter's due figure", async () => {
  await switchWith(goldPromoterAccount(10_000));
  const rows = await entries();
  expect(rows.every((row) => row.dueAt !== null || row.held)).toBe(true);
  // The oldest is past its hold period here yet FirstPromoter still holds
  // it, so the company reviews it rather than it being paid.
  expect(rows.filter((row) => row.held).map((row) => row.amount)).toEqual([
    4_950n,
  ]);
});

it.each([
  { due: 1725, current: null, empty: true },
  { due: 33901, current: 33900, empty: false },
])(
  "flags a campaign due amount of $due unsupported by the promoter's commissions",
  async ({ due, current, empty }) => {
    const ctx = await switchWith(
      goldPromoterAccount(due, empty ? "empty" : undefined, current),
    );
    const result = await status(t, ctx);
    expect(result.status).toBe("attention");
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        externalId: "balance:1",
        message: expect.stringContaining("different unpaid balance"),
      }),
    );
    expect(await entries()).toEqual([]);
  },
);

it("requires a fresh review when an unsupported campaign figure changes again", async () => {
  const ctx = await firstpromoterContext(t);
  await driveConnector(t, ctx.id, goldPromoterAccount(1725, "empty", null));
  const before = await status(t, ctx);
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", { fingerprint: before.fingerprint }),
  );
  expect(response.status).toBe(202);
  await driveConnector(t, ctx.id, goldPromoterAccount(1910, "empty", null));
  const after = await status(t, ctx);
  expect(after.status).toBe("ready");
  expect(after.fingerprint).not.toBe(before.fingerprint);
  expect(await entries()).toEqual([]);
});

it("protects an earlier opening when a saved paid-only snapshot predates balance warnings", async () => {
  const ctx = await switchWith(goldPromoterAccount(30930));
  const base = `${ctx.base}/connectors/${ctx.id}`;
  expect(
    (
      await t.app.request(
        `${base}/refresh`,
        asUser(ctx.cookie, "POST", { apiKey: "local", accountId: "acct-fp" }),
      )
    ).status,
  ).toBe(202);
  const missing = goldPromoterAccount(30930, "paid");
  await driveConnector(t, ctx.id, missing);
  expect(
    (
      await t.app.request(
        `${base}/switch`,
        asUser(ctx.cookie, "POST", {
          fingerprint: (await status(t, ctx)).fingerprint,
        }),
      )
    ).status,
  ).toBe(202);
  await driveConnector(t, ctx.id, missing);
  // A snapshot from the previous release has no warning on the balance.
  await t.deps.db
    .update(migrationConnectorRecords)
    .set({ issues: [] })
    .where(eq(migrationConnectorRecords.externalId, "balance:1"));
  const preview = await parsed(
    t.app.request(`${base}/balance-update`, asUser(ctx.cookie, "GET")),
    BalanceUpdatePreview,
  );
  expect(preview.changes).toEqual([]);
  expect(preview.skipped).toMatchObject([{ reason: "conflict" }]);
  expect((await entries()).map((r) => r.amount)).toEqual([2970n, 30930n]);
});
