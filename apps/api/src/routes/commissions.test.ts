import { ledgerEntries, reconciliationRuns } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { z } from "@hono/zod-openapi";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CommissionJson, CommissionTotalsJson } from "../commissions/json.ts";
import { MembershipJson } from "../programs/json.ts";
import { seedCommission } from "../test/commissions.ts";
import {
  addMember,
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { asUser, newProgram, parsed } from "../test/programs.ts";

const Page = z.object({
  commissions: z.array(CommissionJson),
  nextBefore: z.uuid().nullable(),
});
const Totals = z.object({ totals: z.array(CommissionTotalsJson) });

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

/** A workspace with an auto-approve program and one affiliate. */
async function company() {
  const cookie = await signUp(t.app, `owner-${crypto.randomUUID()}@x.test`);
  const workspaceId = await createWorkspace(
    t.app,
    cookie,
    `ws-${crypto.randomUUID()}`,
  );
  const program = await (
    await t.app.request(
      `/v1/workspaces/${workspaceId}/programs`,
      asUser(cookie, "POST", newProgram({ approval: "auto" })),
    )
  ).json();
  const affiliate = await signUp(
    t.app,
    `ada-${crypto.randomUUID()}@x.test`,
    "Ada Lovelace",
  );
  await t.app.request(
    `/v1/programs/${(program as { slug: string }).slug}/applications`,
    asUser(affiliate, "POST", {}),
  );
  return {
    cookie,
    workspaceId,
    affiliate,
    base: `/v1/workspaces/${workspaceId}`,
  };
}

describe("commissions", () => {
  it("lists commissions newest first, with what's left and their status", async () => {
    const c = await company();
    await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 980n,
      paidDaysAgo: 40,
    });
    await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 980n,
      paidDaysAgo: 5,
      refunded: 490n,
    });

    const page = await parsed(
      t.app.request(`${c.base}/commissions`, asUser(c.cookie, "GET")),
      Page,
    );
    expect(
      page.commissions.map((x) => [x.status, x.net.amount, x.affiliate.name]),
    ).toEqual([
      ["pending", "490", "Ada Lovelace"],
      ["due", "980", "Ada Lovelace"],
    ]);
  });

  it("pages through commissions", async () => {
    const c = await company();
    for (const days of [3, 2, 1]) {
      await seedCommission(t, {
        workspaceId: c.workspaceId,
        amount: 100n,
        paidDaysAgo: days,
      });
    }
    const first = await parsed(
      t.app.request(`${c.base}/commissions?limit=2`, asUser(c.cookie, "GET")),
      Page,
    );
    const second = await parsed(
      t.app.request(
        `${c.base}/commissions?limit=2&before=${first.nextBefore}`,
        asUser(c.cookie, "GET"),
      ),
      Page,
    );
    expect(first.commissions).toHaveLength(2);
    expect(second.commissions).toHaveLength(1);
  });

  it("pages only from the workspace's own commissions", async () => {
    const c = await company();
    const other = await company();
    await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 100n,
      paidDaysAgo: 3,
    });
    const foreign = await seedCommission(t, {
      workspaceId: other.workspaceId,
      amount: 100n,
      paidDaysAgo: 1,
    });
    const page = await parsed(
      t.app.request(
        `${c.base}/commissions?before=${foreign.id}`,
        asUser(c.cookie, "GET"),
      ),
      Page,
    );
    // Another workspace's commission is no cursor: nothing comes after it.
    expect(page.commissions).toEqual([]);
  });

  it("totals what's pending, due and held, by currency, and agrees with the list", async () => {
    const c = await company();
    await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 1_000n,
      paidDaysAgo: 40,
    });
    await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 500n,
      paidDaysAgo: 2,
    });
    await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 300n,
      paidDaysAgo: 2,
      review: "held",
    });
    await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 200n,
      paidDaysAgo: 2,
      refunded: 200n,
    });
    await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 7_000n,
      paidDaysAgo: 40,
      currency: "EUR",
    });

    const { totals } = await parsed(
      t.app.request(`${c.base}/commissions/totals`, asUser(c.cookie, "GET")),
      Totals,
    );
    expect(totals).toEqual([
      { currency: "EUR", pending: "0", due: "7000", held: "0", paid: "0" },
      { currency: "USD", pending: "500", due: "1000", held: "300", paid: "0" },
    ]);

    // The database's status sums match the statuses the list reports.
    const { commissions } = await parsed(
      t.app.request(`${c.base}/commissions`, asUser(c.cookie, "GET")),
      Page,
    );
    const sum = (status: string) =>
      commissions
        .filter((x) => x.status === status && x.net.currency === "USD")
        .reduce((total, x) => total + BigInt(x.net.amount), 0n)
        .toString();
    expect([sum("pending"), sum("due"), sum("held")]).toEqual([
      "500",
      "1000",
      "300",
    ]);
  });
});

describe("reviewing held commissions", () => {
  const review = (
    c: Awaited<ReturnType<typeof company>>,
    id: string,
    decision: string,
    cookie = c.cookie,
  ) =>
    t.app.request(
      `${c.base}/commissions/${id}/review`,
      asUser(cookie, "POST", { decision }),
    );

  it("approving lets it follow the normal hold period", async () => {
    const c = await company();
    const held = await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 980n,
      paidDaysAgo: 2,
      review: "held",
    });
    expect((await review(c, held.id, "approve")).status).toBe(204);
    const page = await parsed(
      t.app.request(`${c.base}/commissions`, asUser(c.cookie, "GET")),
      Page,
    );
    expect(page.commissions[0]?.status).toBe("pending");
  });

  it("rejecting takes it back with a new ledger entry", async () => {
    const c = await company();
    const held = await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 980n,
      paidDaysAgo: 2,
      review: "held",
    });
    await review(c, held.id, "reject");
    const entries = await t.deps.db
      .select()
      .from(ledgerEntries)
      .where(eq(ledgerEntries.commissionId, held.id));
    expect(entries.map((e) => [e.kind, e.amount])).toEqual([
      ["earned", 980n],
      ["rejected", -980n],
    ]);
    expect((await review(c, held.id, "approve")).status).toBe(409);
    // The rejected sale stops counting towards the workspace's usage.
    const recounts = await t.deps.db.execute<{ key: string }>(
      sql`select singleton_key as key from queue_jobs where name = 'usage-recount'`,
    );
    expect([...recounts].map((row) => row.key)).toContain(c.workspaceId);
  });

  it("is for owners and admins of the commission's own workspace", async () => {
    const c = await company();
    const held = await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 980n,
      paidDaysAgo: 2,
      review: "held",
    });
    const member = await addMember(t, {
      workspaceId: c.workspaceId,
      email: "m@x.test",
      role: "member",
    });
    expect((await review(c, held.id, "approve", member)).status).toBe(403);
    const other = await company();
    expect((await review(other, held.id, "approve")).status).toBe(404);
  });
});

describe("affiliate earnings and the daily check", () => {
  it("shows affiliates what they've earned in each program", async () => {
    const c = await company();
    await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 980n,
      paidDaysAgo: 40,
    });
    const mine = await parsed(
      t.app.request("/v1/me/memberships", asUser(c.affiliate, "GET")),
      z.object({ memberships: z.array(MembershipJson) }),
    );
    expect(mine.memberships[0]?.earnings).toEqual([
      { currency: "USD", pending: "0", due: "980", held: "0", paid: "0" },
    ]);
  });

  it("reports the latest check against Stripe", async () => {
    const c = await company();
    const url = `${c.base}/reconciliation`;
    expect(
      await (await t.app.request(url, asUser(c.cookie, "GET"))).json(),
    ).toEqual({ run: null });
    await t.deps.db.insert(reconciliationRuns).values({
      workspaceId: c.workspaceId,
      livemode: false,
      status: "fixed",
      checked: { invoices: 12 },
      fixed: { refunds: 1 },
      startedAt: new Date(),
    });
    expect(
      await (await t.app.request(url, asUser(c.cookie, "GET"))).json(),
    ).toMatchObject({
      run: {
        status: "fixed",
        checked: { invoices: 12 },
        fixed: { refunds: 1 },
      },
    });
  });
});
