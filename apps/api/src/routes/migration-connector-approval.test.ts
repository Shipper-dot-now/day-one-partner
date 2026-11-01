import { affiliates, importedCustomers, ledgerEntries } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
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

async function switchAfter(change: Parameters<typeof rewardfulSource>[0]) {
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
  await driveConnector(t, ctx.id, rewardfulSource(change));
  return status(t, ctx);
}

it("imports records added or edited in a live source after the summary", async () => {
  const result = await switchAfter({
    customer: true,
    affiliateName: "Adaline",
  });
  expect(result.status).not.toBe("ready");
  expect(result.cutoverAt).not.toBeNull();
  const [affiliate] = await t.deps.db.select().from(affiliates);
  expect(affiliate).toBeDefined();
  expect(await t.deps.db.select().from(importedCustomers)).toHaveLength(1);
  expect(
    (await t.deps.db.select().from(ledgerEntries)).map((e) => e.amount),
  ).toEqual([12345n]);
});

it.each([
  ["an unpaid balance", { amount: 23456 }],
  ["a commission becoming pending", { pending: true }],
  ["reward terms", { campaignPaymentLimit: 1 }],
])("returns to the summary when %s changes", async (_, change) => {
  const result = await switchAfter(change);
  expect(result.status).toBe("ready");
  expect(result.cutoverAt).toBeNull();
  expect(result.error).toContain("Reward terms or unpaid balances changed");
  expect(await t.deps.db.select().from(ledgerEntries)).toEqual([]);
  expect(await t.deps.db.select().from(affiliates)).toEqual([]);
});
