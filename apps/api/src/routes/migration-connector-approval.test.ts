import { affiliates, importedCustomers, ledgerEntries } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { z } from "zod";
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

function withClawback(
  pending: boolean,
  reverse: boolean,
  otherOwner = false,
): typeof fetch {
  const base = rewardfulSource({ amount: 10000, pending });
  return async (input) => {
    const response = await base(input);
    if (!String(input).includes("/commissions")) return response;
    const record = z.record(z.string(), z.json());
    const body = z
      .looseObject({ data: z.array(record) })
      .parse(await response.json());
    const original = body.data[0];
    const sale = record.parse(original?.sale);
    if (otherOwner) sale.affiliate = { id: "other" };
    body.data.push({ ...original, sale, id: "clawback", amount: -3000 });
    if (reverse) body.data.reverse();
    return Response.json(body);
  };
}

it.each([false, true])(
  "requires approval of the net balance after a late clawback, pending %s",
  async (pending) => {
    const ctx = await connectorContext(t);
    await driveConnector(
      t,
      ctx.id,
      rewardfulSource({ amount: 10000, pending }),
    );
    const approve = (fingerprint: string | null) =>
      t.app.request(
        `${ctx.base}/connectors/${ctx.id}/switch`,
        asUser(ctx.cookie, "POST", { fingerprint }),
      );
    const original = await status(t, ctx);
    expect((await approve(original.fingerprint)).status).toBe(202);
    await driveConnector(t, ctx.id, withClawback(pending, false));
    const review = await status(t, ctx);
    const totals = [
      {
        currency: "USD",
        amount: pending ? "0" : "7000",
        held: pending ? "7000" : "0",
      },
    ];
    expect(review).toMatchObject({
      status: "ready",
      totals,
      recentAffiliates: [{ totals }],
      counts: { unverifiedCommissions: 0 },
    });
    expect(await t.deps.db.select().from(ledgerEntries)).toEqual([]);
    expect((await approve(original.fingerprint)).status).toBe(409);
    expect((await approve(review.fingerprint)).status).toBe(202);
    await driveConnector(t, ctx.id, withClawback(pending, true));
    await driveConnector(t, ctx.id, withClawback(pending, true));
    expect(await t.deps.db.select().from(ledgerEntries)).toMatchObject([
      { amount: 7000n, openingBalanceHeld: pending, livemode: false },
    ]);
  },
);

it("never nets an excess clawback against another affiliate's opening", async () => {
  const ctx = await connectorContext(t);
  const source = withClawback(false, false, true);
  await driveConnector(t, ctx.id, source);
  const summary = await status(t, ctx);
  expect(summary.totals).toEqual([
    { currency: "USD", amount: "10000", held: "0" },
  ]);
  expect(summary.issues).toContainEqual(
    expect.objectContaining({
      externalId: "clawback",
      message: expect.stringContaining("clawbacks exceed"),
    }),
  );
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", { fingerprint: summary.fingerprint }),
  );
  expect(response.status).toBe(202);
  await driveConnector(t, ctx.id, source);
  expect(await t.deps.db.select().from(ledgerEntries)).toMatchObject([
    { amount: 10000n },
  ]);
});

it.each([0, 3000])(
  "reviews a clawback offset by %i in new commissions due next month",
  async (replacement) => {
    const ctx = await connectorContext(t);
    await driveConnector(t, ctx.id, rewardfulSource({ amount: 10000 }));
    const approve = async () => {
      const response = await t.app.request(
        `${ctx.base}/connectors/${ctx.id}/switch`,
        asUser(ctx.cookie, "POST", {
          fingerprint: (await status(t, ctx)).fingerprint,
        }),
      );
      expect(response.status).toBe(202);
    };
    await approve();
    const due = new Date(Date.now() + 30 * 86400000);
    const source: typeof fetch = async (input) => {
      const response = await withClawback(false, true)(input);
      if (!String(input).includes("/commissions")) return response;
      const body = z
        .looseObject({ data: z.array(z.record(z.string(), z.json())) })
        .parse(await response.json());
      const [deduction, original] = body.data;
      if (replacement)
        body.data.push({
          ...original,
          id: "new",
          state: "pending",
          amount: replacement,
          due_at: due.toISOString(),
        });
      else body.data.push({ ...deduction, id: "remaining", amount: -7000 });
      return Response.json(body);
    };
    await driveConnector(t, ctx.id, source);
    expect(await status(t, ctx)).toMatchObject({
      status: "ready",
      totals: [{ amount: String(replacement ? 10000 : 0), held: "0" }],
      counts: { unverifiedCommissions: 0 },
    });
    expect(await t.deps.db.select().from(ledgerEntries)).toEqual([]);
    await approve();
    await driveConnector(t, ctx.id, source);
    const entries = await t.deps.db.select().from(ledgerEntries);
    expect(entries).toHaveLength(replacement ? 2 : 0);
    if (replacement)
      expect(entries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ amount: 7000n, openingBalanceDueAt: null }),
          expect.objectContaining({ amount: 3000n, openingBalanceDueAt: due }),
        ]),
      );
  },
);
