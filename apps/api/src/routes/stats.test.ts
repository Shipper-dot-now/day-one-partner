import {
  commissions,
  ledgerEntries,
  lockWorkspaceMoney,
  referrals,
} from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seedCommission } from "../test/commissions.ts";
import {
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { asUser, newProgram } from "../test/programs.ts";

const BROWSER =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 Safari/605.1.15";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ proxySecret: PROXY_SECRET });
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

/** A company with one approved affiliate, "ada-lovelace". */
async function company() {
  const cookie = await signUp(t.app, `owner-${crypto.randomUUID()}@x.test`);
  const workspaceId = await createWorkspace(
    t.app,
    cookie,
    `ws-${crypto.randomUUID()}`,
  );
  const program = (await (
    await t.app.request(
      `/v1/workspaces/${workspaceId}/programs`,
      asUser(cookie, "POST", newProgram({ approval: "auto" })),
    )
  ).json()) as { id: string; slug: string };
  const affiliateCookie = await signUp(
    t.app,
    `ada-${crypto.randomUUID()}@x.test`,
    "Ada Lovelace",
  );
  const membership = (await (
    await t.app.request(
      `/v1/programs/${program.slug}/applications`,
      asUser(affiliateCookie, "POST", {}),
    )
  ).json()) as { id: string };
  return {
    cookie,
    workspaceId,
    programId: program.id,
    affiliateCookie,
    affiliateId: membership.id,
  };
}

const PROXY_SECRET = "proxy-secret-for-tests";

function click(workspaceId: string, ip: string) {
  return t.app.request("/v1/track/click", {
    method: "POST",
    headers: {
      "Content-Type": "text/plain",
      "User-Agent": BROWSER,
      "X-Dop-Client-Ip": ip,
      "X-Dop-Proxy-Secret": PROXY_SECRET,
    },
    body: JSON.stringify({ key: workspaceId, code: "ada-lovelace" }),
  });
}

type Co = Awaited<ReturnType<typeof company>>;

function referral(co: Co, customer: string, livemode = false) {
  return t.deps.db.insert(referrals).values({
    workspaceId: co.workspaceId,
    programId: co.programId,
    affiliateId: co.affiliateId,
    livemode,
    stripeCustomerId: customer,
    source: "checkout",
  });
}

/** Three clicks and one test-mode customer (plus one live one, not counted). */
async function withActivity() {
  const co = await company();
  for (const ip of ["203.0.113.1", "203.0.113.2", "203.0.113.3"]) {
    await click(co.workspaceId, ip);
  }
  await referral(co, "cus_test");
  await referral(co, "cus_live", true);
  return co;
}

async function get(cookie: string, path: string) {
  const res = await t.app.request(path, asUser(cookie, "GET"));
  return { res, body: (await res.json()) as Record<string, unknown> };
}

describe("GET /v1/workspaces/{id}/stats", () => {
  it("adds up sales and commissions per currency, refunds taken off", async () => {
    const co = await company();
    await seedCommission(t, {
      workspaceId: co.workspaceId,
      amount: 2000n,
      paidDaysAgo: 2,
      refunded: 500n,
    });
    await seedCommission(t, {
      workspaceId: co.workspaceId,
      amount: 1000n,
      paidDaysAgo: 1,
      currency: "EUR",
    });
    const { body } = await get(
      co.cookie,
      `/v1/workspaces/${co.workspaceId}/stats?days=7`,
    );
    expect(body.money).toEqual({
      sales: [
        { currency: "EUR", amount: "5000" },
        { currency: "USD", amount: "10000" },
      ],
      commissions: [
        { currency: "EUR", amount: "1000" },
        { currency: "USD", amount: "1500" },
      ],
    });
  });

  it("leaves out payments made before the range, whenever their entries landed", async () => {
    const co = await company();
    await seedCommission(t, {
      workspaceId: co.workspaceId,
      amount: 2000n,
      paidDaysAgo: 40,
    });
    const { body } = await get(
      co.cookie,
      `/v1/workspaces/${co.workspaceId}/stats?days=30`,
    );
    expect(body.money).toEqual({ sales: [], commissions: [] });
  });

  it("counts clicks, referred customers and the conversion rate", async () => {
    const co = await withActivity();
    const { res, body } = await get(
      co.cookie,
      `/v1/workspaces/${co.workspaceId}/stats?days=7&tz=Africa/Addis_Ababa`,
    );
    expect(res.status).toBe(200);
    expect(body.totals).toEqual({
      clicks: 3,
      referredCustomers: 1,
      conversionRate: 1 / 3,
    });
    expect(body.daily).toHaveLength(7);
    expect(body.range).toMatchObject({ tz: "Africa/Addis_Ababa" });
    expect(body.topAffiliates).toEqual([
      {
        affiliateId: co.affiliateId,
        name: "Ada Lovelace",
        clicks: 3,
        referredCustomers: 1,
        conversionRate: 1 / 3,
      },
    ]);
  });

  it("narrows to one program", async () => {
    const co = await withActivity();
    const other = crypto.randomUUID();
    const { body } = await get(
      co.cookie,
      `/v1/workspaces/${co.workspaceId}/stats?programId=${other}`,
    );
    expect(body.totals).toMatchObject({ clicks: 0, conversionRate: null });
  });

  it.each(["Mars/Olympus", "%2B05:30"])(
    "rejects the time zone %s",
    async (tz) => {
      const co = await company();
      const { res } = await get(
        co.cookie,
        `/v1/workspaces/${co.workspaceId}/stats?tz=${tz}`,
      );
      expect(res.status).toBe(400);
    },
  );

  it("is hidden from people outside the workspace", async () => {
    const co = await company();
    const { res } = await get(
      co.affiliateCookie,
      `/v1/workspaces/${co.workspaceId}/stats`,
    );
    expect(res.status).toBe(404);
  });
});

describe("GET /v1/me/memberships/{id}/stats", () => {
  it("shows an affiliate their own numbers", async () => {
    const co = await withActivity();
    const { res, body } = await get(
      co.affiliateCookie,
      `/v1/me/memberships/${co.affiliateId}/stats?days=30`,
    );
    expect(res.status).toBe(200);
    expect(body.totals).toEqual({
      clicks: 3,
      referredCustomers: 1,
      conversionRate: 1 / 3,
    });
    expect(body.daily).toHaveLength(30);
    expect(body).not.toHaveProperty("topAffiliates");
  });

  it("hides other affiliates' numbers", async () => {
    const co = await withActivity();
    const { res } = await get(
      co.cookie,
      `/v1/me/memberships/${co.affiliateId}/stats`,
    );
    expect(res.status).toBe(404);
  });
});

it.each([true, false])(
  "omits superseded sales but counts refunded sales, reassignment %s",
  async (reassigned) => {
    const co = await company();
    const sale = { workspaceId: co.workspaceId, amount: 980n, paidDaysAgo: 1 };
    const row = await seedCommission(t, sale);
    await t.deps.db.transaction(async (tx) => {
      await lockWorkspaceMoney(tx, co.workspaceId);
      if (reassigned)
        await tx
          .update(commissions)
          .set({ reassignedAt: new Date() })
          .where(eq(commissions.id, row.id));
      await tx.insert(ledgerEntries).values({
        workspaceId: co.workspaceId,
        affiliateId: row.affiliateId,
        commissionId: row.id,
        livemode: false,
        currency: row.currency,
        kind: "superseded",
        amount: -row.amount,
        idempotencyKey: `superseded:${row.id}`,
      });
    });
    await seedCommission(t, { ...sale, refunded: sale.amount });
    const { body } = await get(
      co.cookie,
      `/v1/workspaces/${co.workspaceId}/stats?days=7`,
    );
    expect(body.money).toEqual({
      sales: [{ currency: "USD", amount: "4900" }],
      commissions: [],
    });
  },
);
