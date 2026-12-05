import { affiliates, ledgerEntries, programs, user } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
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
