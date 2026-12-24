import { ledgerEntries, type MigrationRawRow, migrationRecords } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { BalanceUpdatePreview } from "@dop/migrations/connectors";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { z } from "zod";
import {
  connectorContext,
  driveConnector,
  rewardfulSource,
  status,
} from "../test/connector-source.ts";
import { goldPromoterAccount } from "../test/firstpromoter-gold-promoter.ts";
import { firstpromoterContext } from "../test/firstpromoter-source.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser, parsed } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

type Changes = {
  reissued?: boolean;
  amount?: number;
  inFlight?: boolean;
  pending?: boolean;
};

function source(
  owner: string | null,
  changes: Changes = {},
  separate = false,
): typeof fetch {
  const base = rewardfulSource({
    amount: changes.amount ?? 10000,
    payout: changes.inFlight ?? false,
    pending: changes.pending ?? false,
  });
  return async (input) => {
    const body = z
      .looseObject({ data: z.array(z.record(z.string(), z.json())) })
      .parse(await (await base(input)).json());
    const path = new URL(String(input)).pathname;
    if (separate && path.endsWith("/campaigns"))
      body.data.push({ ...body.data[0], id: "campaign2", name: "Other" });
    if (path.endsWith("/affiliates"))
      body.data.push({
        ...body.data[0],
        id: "promoter2",
        campaign: { id: separate ? "campaign2" : "campaign1" },
        email: "bob@connector.example",
        links: [
          {
            id: "link2",
            token: "bob",
            url: "https://merchant.example/?via=bob",
          },
        ],
      });
    if (path.endsWith("/commissions"))
      body.data = commissionRows(body.data[0], owner, changes, separate);
    return Response.json(body);
  };
}

function commissionRows(
  record: MigrationRawRow | undefined,
  owner: string | null,
  changes: Changes,
  separate: boolean,
) {
  if (!owner) return [];
  if (owner === "invalid") return [{ id: "commission1" }];
  if (!record) throw new Error("Missing commission");
  if (separate && owner === "promoter2") record.campaign = { id: "campaign2" };
  if (changes.reissued) record.id = "commission2";
  const sale = z.record(z.string(), z.json()).parse(record.sale);
  return [{ ...record, sale: { ...sale, affiliate: { id: owner } } }];
}

async function setup(separate = false) {
  const ctx = await connectorContext(t);
  const post = (action: string, body: object) =>
    t.app.request(
      `${ctx.base}/connectors/${ctx.id}/${action}`,
      asUser(ctx.cookie, "POST", body),
    );
  const read = async (owner: string | null, changes?: Changes) => {
    const fetch = source(owner, changes, separate);
    expect((await driveConnector(t, ctx.id, fetch)).status).toBe("ready");
    expect(
      (
        await post("switch", {
          fingerprint: (await status(t, ctx)).fingerprint,
        })
      ).status,
    ).toBe(202);
    await driveConnector(t, ctx.id, fetch);
  };
  await read("promoter1");
  return {
    ctx,
    post,
    refresh: async (owner: string | null, changes?: Changes) => {
      expect((await post("refresh", { apiKey: "local" })).status).toBe(202);
      await read(owner, changes);
    },
    preview: () =>
      parsed(
        t.app.request(
          `${ctx.base}/connectors/${ctx.id}/balance-update`,
          asUser(ctx.cookie, "GET"),
        ),
        BalanceUpdatePreview,
      ),
    apply: (fingerprint: string) => post("balance-update", { fingerprint }),
  };
}

async function amounts() {
  const rows = await t.deps.db.select().from(ledgerEntries);
  return rows
    .map((row) => row.amount)
    .sort((a, b) => (a < b ? -1 : Number(a > b)));
}

it.each(["promoter2", null])(
  "offsets the former owner's last sale when the new owner is %s",
  async (owner) => {
    const c = await setup();
    await c.refresh(owner);
    const preview = await c.preview();
    expect(await amounts()).toEqual([10000n]);
    expect(
      preview.changes
        .map((row) => [
          row.affiliate.email,
          row.before.owed.amount,
          row.after.owed.amount,
        ])
        .sort(),
    ).toEqual([
      ["ada@connector.example", "10000", "0"],
      ...(owner ? [["bob@connector.example", "0", "10000"]] : []),
    ]);
    expect((await c.apply(preview.fingerprint)).status).toBe(200);
    expect((await c.apply(preview.fingerprint)).status).toBe(409);
    expect((await c.preview()).changes).toEqual([]);
    expect(await amounts()).toEqual(
      owner ? [-10000n, 10000n, 10000n] : [-10000n, 10000n],
    );
    if (owner) {
      await c.refresh("promoter1");
      const back = await c.preview();
      expect(back.changes).toHaveLength(2);
      expect((await c.apply(back.fingerprint)).status).toBe(200);
      expect((await c.preview()).changes).toEqual([]);
      expect(await amounts()).toEqual([
        -10000n,
        -10000n,
        10000n,
        10000n,
        10000n,
      ]);
    }
  },
);

it.each([false, true])(
  "blocks a transfer if the former balance was corrected after preview, separate campaigns %s",
  async (separate) => {
    const c = await setup(separate);
    await c.refresh("promoter2");
    const preview = await c.preview();
    const [record] = await t.deps.db
      .select()
      .from(migrationRecords)
      .where(eq(migrationRecords.kind, "balance"));
    const reverse = await t.app.request(
      `${c.ctx.base}/balances/${record?.id}/reverse`,
      asUser(c.ctx.cookie, "POST", { reason: "Already paid at source" }),
    );
    expect(reverse.status).toBe(200);
    expect((await c.apply(preview.fingerprint)).status).toBe(409);
    const updated = await c.preview();
    expect(updated.changes).toEqual([]);
    expect(updated.skipped.map((row) => row.reason)).toContain("reversed");
    expect(await amounts()).toEqual([-10000n, 10000n]);
  },
);

it("leaves both balances alone after source payouts are confirmed off", async () => {
  const c = await setup();
  expect((await c.post("source-stopped", { confirmed: true })).ok).toBe(true);
  await c.refresh("promoter2");
  expect((await c.preview()).changes).toEqual([]);
  expect(await amounts()).toEqual([10000n]);
});

it("keeps the previous balance for review when the only commission is unreadable", async () => {
  const c = await setup();
  await c.refresh("invalid");
  const update = await c.preview();
  expect(update.changes).toEqual([]);
  expect(update.skipped).toMatchObject([{ reason: "conflict" }]);
  expect(await amounts()).toEqual([10000n]);
});

it("waits for approval when a sale moves under a replacement commission ID and amount", async () => {
  const c = await setup();
  await c.refresh("promoter2", { reissued: true, amount: 6275 });
  expect(await amounts()).toEqual([10000n]);
  const preview = await c.preview();
  expect(preview.changes).toHaveLength(2);
  expect((await c.apply(preview.fingerprint)).status).toBe(200);
  expect(await amounts()).toEqual([-10000n, 6275n, 10000n]);
});

it("keeps the previous opening while the reassigned commission has an in flight payout", async () => {
  const c = await setup();
  await c.refresh("promoter2", { inFlight: true });
  const preview = await c.preview();
  expect(preview.changes).toEqual([]);
  expect(preview.skipped.length).toBeGreaterThan(0);
  expect(await amounts()).toEqual([10000n]);
});

it("restores a removed sale at a corrected amount only through an approved update", async () => {
  const c = await setup();
  await c.refresh(null);
  expect((await c.apply((await c.preview()).fingerprint)).status).toBe(200);
  await c.refresh("promoter1", { amount: 7299 });
  expect(await amounts()).toEqual([-10000n, 10000n]);
  const preview = await c.preview();
  expect(preview.changes).toHaveLength(1);
  expect((await c.apply(preview.fingerprint)).status).toBe(200);
  expect(await amounts()).toEqual([-10000n, 7299n, 10000n]);
});

it("moves the replacement amount into held money without leaving the former owner payable", async () => {
  const c = await setup();
  await c.refresh("promoter2", { pending: true, amount: 4999 });
  const preview = await c.preview();
  expect(preview.changes).toHaveLength(2);
  expect(
    preview.changes.find((row) => row.affiliate.email.startsWith("bob"))?.after
      .held.amount,
  ).toBe("4999");
  expect((await c.apply(preview.fingerprint)).status).toBe(200);
  expect(await amounts()).toEqual([-10000n, 4999n, 10000n]);
  const rows = await t.deps.db.select().from(ledgerEntries);
  expect(rows.find((row) => row.amount === 4999n)?.openingBalanceHeld).toBe(
    true,
  );
});

it.each(["empty", "paid"] as const)(
  "keeps a missing FirstPromoter commission list in review if the source still reports money owed, %s",
  async (kind) => {
    const ctx = await firstpromoterContext(t);
    const base = `${ctx.base}/connectors/${ctx.id}`;
    const original = goldPromoterAccount(30930);
    const missing = goldPromoterAccount(30930, kind);
    const read = async (fetch: typeof original) => {
      await driveConnector(t, ctx.id, fetch);
      const fingerprint = (await status(t, ctx)).fingerprint;
      const response = await t.app.request(
        `${base}/switch`,
        asUser(ctx.cookie, "POST", { fingerprint }),
      );
      expect(response.status).toBe(202);
      await driveConnector(t, ctx.id, fetch);
    };
    await read(original);
    const before = await amounts();
    expect(before).toEqual([2970n, 30930n]);
    expect(
      (
        await t.app.request(
          `${base}/refresh`,
          asUser(ctx.cookie, "POST", { apiKey: "local", accountId: "acct-fp" }),
        )
      ).status,
    ).toBe(202);
    await read(missing);
    const preview = await parsed(
      t.app.request(`${base}/balance-update`, asUser(ctx.cookie, "GET")),
      BalanceUpdatePreview,
    );
    expect(preview.changes).toEqual([]);
    expect(preview.skipped).toMatchObject([{ reason: "conflict" }]);
    expect(await amounts()).toEqual(before);
  },
);
