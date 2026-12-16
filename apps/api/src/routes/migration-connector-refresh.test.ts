import {
  affiliates,
  ledgerBalances,
  ledgerEntries,
  migrationConnectors,
  referralCodes,
  user,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { driveConnector, status } from "../test/connector-source.ts";
import {
  firstpromoterContext,
  firstpromoterSource,
} from "../test/firstpromoter-source.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

// An import that switched, then is read again: what was held back and now
// adds up comes across, as does an affiliate new there, and nothing already
// imported is brought in twice. Once the old tool's payouts are confirmed
// off, only affiliates and their codes come across, never a balance.

// Each test runs the whole import three times over: read, switch, read again.
vi.setConfig({ testTimeout: 20_000 });

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

const CAMPAIGN = 4210;
type Context = Awaited<ReturnType<typeof firstpromoterContext>>;

function promoter(id: number, owed: number) {
  return {
    id,
    email: `partner-${id}@firstpromoter.example`,
    name: `Partner ${id}`,
    balances: {
      current_balance: { cash: owed },
      [`camp_${CAMPAIGN}_pending_balance`]: { cash: owed },
    },
    promoter_campaigns: [
      {
        id: 100 + id,
        campaign_id: CAMPAIGN,
        promoter_id: id,
        state: "accepted",
        ref_token: `partner-${id}`,
        campaign: { id: CAMPAIGN, name: "Gold Affiliates" },
        rewards_for_promoters: [{ reward_id: 52817 }],
      },
    ],
  };
}

function commission(id: number, promoterId: number, amount: number) {
  return {
    id,
    status: "approved",
    is_paid: false,
    amount,
    unit: "cash",
    sale_amount: amount * 5,
    original_sale_amount: amount * 5,
    original_sale_currency: "USD",
    created_at: "2026-10-01T12:00:00Z",
    event_id: `in_${id}`,
    promoter_campaign: { campaign_id: CAMPAIGN, promoter_id: promoterId },
    referral: null,
  };
}

/** Partner 2's balance doesn't add up at first, so it's held back. */
const atSwitch = firstpromoterSource({
  promoters: [promoter(1, 3580), promoter(2, 5000)],
  commissions: [commission(11, 1, 3580), commission(12, 2, 3000)],
});

/** Later it adds up, and partner 3 has joined with an older commission. */
const later = firstpromoterSource({
  promoters: [promoter(1, 3580), promoter(2, 3000), promoter(3, 1000)],
  commissions: [
    commission(11, 1, 3580),
    commission(12, 2, 3000),
    commission(13, 3, 1000),
  ],
});

async function switchNow(ctx: Context, source: typeof fetch) {
  const response = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/switch`,
    asUser(ctx.cookie, "POST", {
      fingerprint: (await status(t, ctx)).fingerprint,
    }),
  );
  expect(response.status).toBe(202);
  return driveConnector(t, ctx.id, source);
}

const refresh = (ctx: Context, accountId = "acct-fp") =>
  t.app.request(
    `${ctx.base}/connectors/${ctx.id}/refresh`,
    asUser(ctx.cookie, "POST", { apiKey: "fp-test-key-again", accountId }),
  );

/** Opening balances: one line per ledger entry, by affiliate email. */
async function openingBalances() {
  const rows = await t.deps.db
    .select({ email: user.email, amount: ledgerEntries.amount })
    .from(ledgerEntries)
    .innerJoin(affiliates, eq(affiliates.id, ledgerEntries.affiliateId))
    .innerJoin(user, eq(user.id, affiliates.userId))
    .where(eq(ledgerEntries.kind, "opening_balance"));
  return rows.map((row) => `${row.email.split("@")[0]}: ${row.amount}`).sort();
}

async function cutoverOf(ctx: Context) {
  const [row] = await t.deps.db
    .select({ cutoverAt: migrationConnectors.cutoverAt })
    .from(migrationConnectors)
    .where(eq(migrationConnectors.id, ctx.id));
  return row?.cutoverAt?.toISOString() ?? null;
}

async function switched() {
  const ctx = await firstpromoterContext(t);
  await driveConnector(t, ctx.id, atSwitch);
  await switchNow(ctx, atSwitch);
  return ctx;
}

it("brings across what was held back and what's new, once, at the same cutover", async () => {
  const ctx = await switched();
  expect(await openingBalances()).toEqual(["partner-1: 3580"]);
  const cutover = await cutoverOf(ctx);

  const response = await refresh(ctx);
  expect(response.status).toBe(202);
  expect(JSON.stringify(await response.json())).not.toContain("fp-test-key");
  // Read again into a summary first: nothing moves until it's applied.
  const summary = await driveConnector(t, ctx.id, later);
  expect(summary.status).toBe("ready");
  expect(await openingBalances()).toEqual(["partner-1: 3580"]);
  expect(await cutoverOf(ctx)).toBe(cutover);

  const done = await switchNow(ctx, later);
  expect(["completed", "attention"]).toContain(done.status);
  expect(await openingBalances()).toEqual([
    "partner-1: 3580",
    "partner-2: 3000",
    "partner-3: 1000",
  ]);
  expect(await cutoverOf(ctx)).toBe(cutover);
  const members = await t.deps.db
    .select({ id: affiliates.id })
    .from(affiliates);
  expect(members).toHaveLength(3);
  // The key isn't kept once the import has finished again.
  const [row] = await t.deps.db
    .select({ key: migrationConnectors.encryptedCredentials })
    .from(migrationConnectors)
    .where(eq(migrationConnectors.id, ctx.id));
  expect(row?.key).toBeNull();
});

it("leaves an imported balance alone, for the balance update to correct", async () => {
  const ctx = await switched();
  // Since the switch, FirstPromoter has paid partner 1 itself.
  const paid = firstpromoterSource({
    promoters: [promoter(1, 0), promoter(2, 5000)],
    commissions: [
      { ...commission(11, 1, 3580), is_paid: true },
      commission(12, 2, 3000),
    ],
  });
  await refresh(ctx);
  await driveConnector(t, ctx.id, paid);
  await switchNow(ctx, paid);
  expect(await openingBalances()).toEqual(["partner-1: 3580"]);

  const path = `${ctx.base}/connectors/${ctx.id}/balance-update`;
  const update = (await (
    await t.app.request(path, asUser(ctx.cookie, "GET"))
  ).json()) as { fingerprint: string; changes: unknown[] };
  expect(update.changes).toHaveLength(1);
  const applied = await t.app.request(
    path,
    asUser(ctx.cookie, "POST", { fingerprint: update.fingerprint }),
  );
  expect(applied.status).toBe(200);
  const [owed] = await ledgerBalances(t.deps.db, {
    workspaceId: ctx.workspaceId,
    livemode: false,
    now: new Date(),
  });
  expect(owed).toMatchObject({ due: 0n, pending: 0n, held: 0n });
});

it("changes nothing when the source says the same", async () => {
  const ctx = await switched();
  await refresh(ctx);
  await driveConnector(t, ctx.id, atSwitch);
  await switchNow(ctx, atSwitch);
  expect(await openingBalances()).toEqual(["partner-1: 3580"]);
});

it("gives an affiliate already in a code the source added since, never one someone else holds", async () => {
  const ctx = await switched();
  const token = (id: number, ref: string) => {
    const p = promoter(id, id === 1 ? 3580 : 5000);
    return {
      ...p,
      promoter_campaigns: [{ ...p.promoter_campaigns[0], ref_token: ref }],
    };
  };
  const renamed = firstpromoterSource({
    promoters: [token(1, "sam-new"), token(2, "partner-1")],
    commissions: [commission(11, 1, 3580), commission(12, 2, 3000)],
  });
  await refresh(ctx);
  await driveConnector(t, ctx.id, renamed);
  await switchNow(ctx, renamed);
  const codes = await t.deps.db
    .select({ email: user.email, code: referralCodes.code })
    .from(referralCodes)
    .innerJoin(affiliates, eq(affiliates.id, referralCodes.affiliateId))
    .innerJoin(user, eq(user.id, affiliates.userId));
  expect(
    codes.map((c) => `${c.email.split("@")[0]}: ${c.code}`).sort(),
  ).toEqual([
    "partner-1: partner-1",
    "partner-1: sam-new",
    "partner-2: partner-2",
  ]);
});

it("is only for an import that has finished its switch", async () => {
  const ctx = await firstpromoterContext(t);
  await driveConnector(t, ctx.id, atSwitch);
  const early = await refresh(ctx);
  expect(early.status).toBe(409);
  expect(await early.text()).toContain("finished its switch");
});

it("can be read again with the right key after the source rejected one", async () => {
  const ctx = await switched();
  const cutover = await cutoverOf(ctx);
  await refresh(ctx);
  const rejected: typeof fetch = () =>
    Promise.resolve(new Response("{}", { status: 401 }));
  await expect(driveConnector(t, ctx.id, rejected)).rejects.toThrow(
    "rejected these credentials",
  );
  // The worker records a step that can't go on as a failed import.
  await t.deps.db
    .update(migrationConnectors)
    .set({ status: "failed", error: "The source rejected these credentials." })
    .where(eq(migrationConnectors.id, ctx.id));
  // Nothing moved, and the import is still the switched one.
  expect(await openingBalances()).toEqual(["partner-1: 3580"]);
  expect(await cutoverOf(ctx)).toBe(cutover);

  expect((await refresh(ctx)).status).toBe(202);
  expect((await driveConnector(t, ctx.id, later)).status).toBe("ready");
  await switchNow(ctx, later);
  expect(await openingBalances()).toEqual([
    "partner-1: 3580",
    "partner-2: 3000",
    "partner-3: 1000",
  ]);
  expect(await cutoverOf(ctx)).toBe(cutover);
});

it("refuses another FirstPromoter account's key", async () => {
  const ctx = await switched();
  const other = await refresh(ctx, "acct-other");
  expect(other.status).toBe(409);
  expect(await other.text()).toContain("different FirstPromoter account");
});

it("after payouts are confirmed off, brings in only new affiliates and codes, never a balance", async () => {
  const ctx = await switched();
  const stopped = await t.app.request(
    `${ctx.base}/connectors/${ctx.id}/source-stopped`,
    asUser(ctx.cookie, "POST", { confirmed: true }),
  );
  expect(stopped.status).toBeLessThan(300);
  expect(await openingBalances()).toEqual(["partner-1: 3580"]);

  expect((await refresh(ctx)).status).toBe(202);
  expect((await driveConnector(t, ctx.id, later)).status).toBe("ready");
  const done = await switchNow(ctx, later);
  expect(["completed", "attention"]).toContain(done.status);

  // Partner 3 joined since, and comes in with their code...
  const codes = await t.deps.db
    .select({ email: user.email, code: referralCodes.code })
    .from(referralCodes)
    .innerJoin(affiliates, eq(affiliates.id, referralCodes.affiliateId))
    .innerJoin(user, eq(user.id, affiliates.userId));
  expect(codes.map((c) => c.code).sort()).toEqual([
    "partner-1",
    "partner-2",
    "partner-3",
  ]);
  // ...but no balance moves: partner 2's stays held, partner 3's isn't
  // imported, and payouts stay confirmed off.
  expect(await openingBalances()).toEqual(["partner-1: 3580"]);
  const [row] = await t.deps.db
    .select({ stoppedAt: migrationConnectors.sourceStoppedAt })
    .from(migrationConnectors)
    .where(eq(migrationConnectors.id, ctx.id));
  expect(row?.stoppedAt).not.toBeNull();
});
