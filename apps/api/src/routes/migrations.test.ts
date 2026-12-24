import {
  affiliates,
  ledgerEntries,
  migrationRecords,
  migrationRuns,
  referrals,
  user,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { commissionTotals } from "../commissions/queries.ts";
import { type MigrationInput, MigrationSummary } from "../migrations/json.ts";
import { ProgramJson } from "../programs/json.ts";
import {
  addMember,
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { asUser, newProgram, parsed } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());
async function setup() {
  const cookie = await signUp(t.app, "owner@x.test");
  const workspaceId = await createWorkspace(t.app, cookie, "acme");
  const program = await parsed(
    t.app.request(
      `/v1/workspaces/${workspaceId}/programs`,
      asUser(cookie, "POST", newProgram()),
    ),
    ProgramJson,
  );
  const data: MigrationInput = {
    source: "rewardful",
    sourceAccount: "old-company",
    programId: program.id,
    livemode: false,
    cutoverAt: "2026-01-01T00:00:00.000Z",
    promoters: [
      {
        id: "a1",
        email: "affiliate@x.test",
        name: "Ada",
        status: "approved",
        codes: ["ada"],
        links: ["https://acme.test/?via=ada"],
      },
    ],
    customers: [
      {
        id: "r1",
        promoterId: "a1",
        stripeCustomerId: "cus_migrated",
        referredAt: "2025-01-01T00:00:00.000Z",
        firstPaidAt: "2025-02-01T00:00:00.000Z",
        commissionedPayments: 3,
      },
    ],
    balances: [
      {
        id: "b1",
        promoterId: "a1",
        amount: "9007199254740993",
        currency: "USD",
      },
    ],
  };
  const path = `/v1/workspaces/${workspaceId}/migrations`;
  return { data, cookie, workspaceId, path };
}
async function send(
  ctx: Awaited<ReturnType<typeof setup>>,
  preview = true,
  data = ctx.data,
) {
  const planned = await parsed(
    t.app.request(
      ctx.path,
      asUser(ctx.cookie, "POST", { data, preview: true }),
    ),
    MigrationSummary,
  );
  if (preview) return planned;
  return parsed(
    t.app.request(
      ctx.path,
      asUser(ctx.cookie, "POST", {
        data,
        preview: false,
        fingerprint: planned.fingerprint,
      }),
    ),
    MigrationSummary,
  );
}
it("previews without leaving users, referrals or money; imports exact balances once", async () => {
  const ctx = await setup();
  expect(await send(ctx)).toMatchObject({
    promoters: 1,
    customers: 1,
    balances: 1,
    totals: [{ currency: "USD", amount: "9007199254740993" }],
  });
  expect(await t.deps.db.select().from(affiliates)).toHaveLength(0);
  expect(await t.deps.db.select().from(referrals)).toHaveLength(0);
  expect(await t.deps.db.select().from(ledgerEntries)).toHaveLength(0);
  expect(await t.deps.db.select().from(user)).toHaveLength(1);
  await send(ctx, false);
  expect(await send(ctx, false)).toMatchObject({
    promoters: 0,
    customers: 0,
    balances: 0,
    skipped: 3,
  });
  expect(await t.deps.db.select().from(ledgerEntries)).toMatchObject([
    { amount: 9007199254740993n, kind: "opening_balance" },
  ]);
  expect(await t.deps.db.select().from(migrationRecords)).toHaveLength(3);
  expect(await t.deps.db.select().from(migrationRuns)).toHaveLength(1);
  expect(
    await commissionTotals(t.deps.db, {
      workspaceId: ctx.workspaceId,
      livemode: false,
      now: new Date(),
    }),
  ).toEqual([
    {
      currency: "USD",
      pending: "0",
      due: "9007199254740993",
      held: "0",
      paid: "0",
    },
  ]);
  expect(
    await commissionTotals(t.deps.db, {
      workspaceId: ctx.workspaceId,
      livemode: true,
      now: new Date(),
    }),
  ).toEqual([]);
});
it("rejects changed source records and a second opening snapshot", async () => {
  const ctx = await setup();
  await send(ctx, false);
  const changed = structuredClone(ctx.data);
  const balance = changed.balances[0];
  if (!balance) throw new Error("Missing fixture balance");
  balance.amount = "99";
  expect(
    (
      await t.app.request(
        ctx.path,
        asUser(ctx.cookie, "POST", { data: changed, preview: true }),
      )
    ).status,
  ).toBe(409);
  balance.id = "different-snapshot";
  expect(
    (
      await t.app.request(
        ctx.path,
        asUser(ctx.cookie, "POST", { data: changed, preview: true }),
      )
    ).status,
  ).toBe(409);
  expect(await t.deps.db.select().from(ledgerEntries)).toHaveLength(1);
});
it("rolls back a whole batch when a code or customer conflicts", async () => {
  const ctx = await setup();
  const promoter = ctx.data.promoters[0];
  if (!promoter) throw new Error("Missing fixture promoter");
  ctx.data.promoters.push({
    ...promoter,
    id: "a2",
    email: "other@x.test",
  });
  const response = await t.app.request(
    ctx.path,
    asUser(ctx.cookie, "POST", { data: ctx.data, preview: true }),
  );
  expect(response.status).toBe(409);
  expect(await t.deps.db.select().from(affiliates)).toHaveLength(0);
  expect(await t.deps.db.select().from(user)).toHaveLength(1);
});
it("protects workspace and role boundaries and requires an unchanged preview", async () => {
  const ctx = await setup();
  const member = await addMember(t, {
    workspaceId: ctx.workspaceId,
    email: "member@x.test",
    role: "member",
  });
  expect(
    (
      await t.app.request(
        ctx.path,
        asUser(member, "POST", { data: ctx.data, preview: true }),
      )
    ).status,
  ).toBe(403);
  const outsider = await signUp(t.app, "outsider@x.test");
  expect(
    (
      await t.app.request(
        ctx.path,
        asUser(outsider, "POST", { data: ctx.data, preview: true }),
      )
    ).status,
  ).toBe(404);
  expect(
    (
      await t.app.request(
        ctx.path,
        asUser(ctx.cookie, "POST", { data: ctx.data, preview: false }),
      )
    ).status,
  ).toBe(409);
  const preview = await send(ctx);
  const data = { ...ctx.data, sourceAccount: "changed" };
  expect(
    (
      await t.app.request(
        ctx.path,
        asUser(ctx.cookie, "POST", {
          data,
          preview: false,
          fingerprint: preview.fingerprint,
        }),
      )
    ).status,
  ).toBe(409);
});
it("concurrent imports cannot duplicate balances", async () => {
  const ctx = await setup();
  const preview = await send(ctx);
  const responses = await Promise.all(
    [1, 2].map(() =>
      t.app.request(
        ctx.path,
        asUser(ctx.cookie, "POST", {
          data: ctx.data,
          preview: false,
          fingerprint: preview.fingerprint,
        }),
      ),
    ),
  );
  expect(responses.map((response) => response.status)).toEqual([200, 200]);
  expect(await t.deps.db.select().from(ledgerEntries)).toHaveLength(1);
});

it("returns a validation response for malformed money without writing anything", async () => {
  const ctx = await setup();
  const balance = ctx.data.balances[0];
  if (!balance) throw new Error("Missing balance fixture");
  balance.amount = "12.50";
  const response = await t.app.request(
    ctx.path,
    asUser(ctx.cookie, "POST", { data: ctx.data, preview: true }),
  );
  expect(response.status).toBe(400);
  expect(await t.deps.db.select().from(ledgerEntries)).toHaveLength(0);
  expect(await t.deps.db.select().from(affiliates)).toHaveLength(0);
});

it.each(["held", "dated", "payable"])(
  "rejects a second direct snapshot after a %s opening",
  async (kind) => {
    const ctx = await setup();
    const row = ctx.data.balances[0];
    if (!row) throw new Error("Missing balance");
    row.amount = "23107";
    if (kind === "held") row.held = true;
    if (kind === "dated") row.dueAt = "2035-01-01T00:00:00.000Z";
    await send(ctx, false);
    expect((await send(ctx, false)).skipped).toBe(3);
    const next = { ...row, id: "other", held: kind === "payable" };
    delete next.dueAt;
    const data = { ...ctx.data, balances: [next] };
    const response = await t.app.request(
      ctx.path,
      asUser(ctx.cookie, "POST", { data, preview: true }),
    );
    expect(response.status).toBe(409);
    expect(await t.deps.db.select().from(ledgerEntries)).toHaveLength(1);
  },
);
