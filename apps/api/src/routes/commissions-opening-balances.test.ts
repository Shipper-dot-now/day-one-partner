import { affiliates, ledgerEntries } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { z } from "@hono/zod-openapi";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { OpeningBalanceJson } from "../commissions/opening-balances.ts";
import { commissionCompany } from "../test/commission-company.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser, parsed } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

const Balances = z.object({ balances: z.array(OpeningBalanceJson) });

it("lists each affiliate's imported balance apart from commissions, owed and held", async () => {
  const { cookie, workspaceId, base } = await commissionCompany(t);
  const [affiliate] = await t.deps.db.select().from(affiliates);
  if (!affiliate) throw new Error("Expected an affiliate");
  const entry = (key: string, amount: bigint, held: boolean) => ({
    workspaceId,
    affiliateId: affiliate.id,
    livemode: false,
    kind: "opening_balance" as const,
    amount,
    currency: "USD",
    openingBalanceHeld: held,
    idempotencyKey: key,
  });
  await t.deps.db.insert(ledgerEntries).values([
    entry("import:1", 12_345n, false),
    entry("import:2", 5_000n, true),
    // A later correction is its own entry; the list is net of it.
    entry("correction:1", -1_000n, false),
  ]);

  const { balances } = await parsed(
    t.app.request(
      `${base}/commissions/opening-balances`,
      asUser(cookie, "GET"),
    ),
    Balances,
  );
  expect(balances).toEqual([
    {
      affiliate: expect.objectContaining({ name: "Ada Lovelace" }),
      owed: { amount: "11345", currency: "USD" },
      held: { amount: "5000", currency: "USD" },
    },
  ]);
});

it("shows nothing for a workspace that imported no balances", async () => {
  const { cookie, base } = await commissionCompany(t);
  expect(
    await parsed(
      t.app.request(
        `${base}/commissions/opening-balances`,
        asUser(cookie, "GET"),
      ),
      Balances,
    ),
  ).toEqual({ balances: [] });
});
