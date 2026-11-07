import { affiliateCommissionRules, affiliates, user } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { z } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  AffiliatePageJson,
  CommissionRuleJson,
  MembershipJson,
  ProgramJson,
} from "../programs/json.ts";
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

/** A workspace with a program and one approved affiliate. */
async function company() {
  const cookie = await signUp(t.app, `${crypto.randomUUID()}@x.test`);
  const workspaceId = await createWorkspace(
    t.app,
    cookie,
    `ws-${crypto.randomUUID()}`,
  );
  const program = await parsed(
    t.app.request(
      `/v1/workspaces/${workspaceId}/programs`,
      asUser(cookie, "POST", newProgram()),
    ),
    ProgramJson,
  );
  const email = `${crypto.randomUUID()}@x.test`;
  const affiliateCookie = await signUp(t.app, email);
  const [ada] = await t.deps.db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, email));
  if (!ada) throw new Error("No affiliate user");
  const [affiliate] = await t.deps.db
    .insert(affiliates)
    .values({
      workspaceId,
      programId: program.id,
      userId: ada.id,
      status: "approved",
    })
    .returning();
  if (!affiliate) throw new Error("No affiliate");
  return {
    cookie,
    affiliateCookie,
    workspaceId,
    affiliateId: affiliate.id,
    rate: `/v1/workspaces/${workspaceId}/affiliates/${affiliate.id}/commission`,
    list: `/v1/workspaces/${workspaceId}/programs/${program.id}/affiliates`,
  };
}

type Company = Awaited<ReturnType<typeof company>>;

const thirtyPercent = {
  reward: { type: "percentage", basisPoints: 3_000 },
  duration: { type: "lifetime" },
  initialReward: { basisPoints: 5_000, payments: 2 },
};

const listed = async (c: Company) =>
  (
    await parsed(
      t.app.request(c.list, asUser(c.cookie, "GET")),
      AffiliatePageJson,
    )
  ).affiliates[0]?.commission;

describe("affiliate custom rates", () => {
  it("sets, changes and removes an affiliate's custom rate", async () => {
    const c = await company();
    expect(await listed(c)).toBeNull();

    const set = await t.app.request(
      c.rate,
      asUser(c.cookie, "PUT", thirtyPercent),
    );
    expect(set.status).toBe(200);
    expect(CommissionRuleJson.parse(await set.json())).toEqual(thirtyPercent);
    expect(await listed(c)).toEqual(thirtyPercent);

    const flat = {
      reward: { type: "flat", amount: { amount: "2500", currency: "EUR" } },
      duration: { type: "once" },
    };
    const changed = await t.app.request(c.rate, asUser(c.cookie, "PUT", flat));
    expect(changed.status).toBe(200);
    expect(await listed(c)).toEqual(flat);
    const rows = await t.deps.db.select().from(affiliateCommissionRules);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      workspaceId: c.workspaceId,
      commissionAmount: 2_500n,
      commissionInitialBasisPoints: null,
    });
    expect(rows[0]?.updatedByUserId).not.toBeNull();

    const removed = await t.app.request(c.rate, asUser(c.cookie, "DELETE"));
    expect(removed.status).toBe(204);
    expect(await listed(c)).toBeNull();
    // Removing it again is still fine: the affiliate is on the program's rate.
    const again = await t.app.request(c.rate, asUser(c.cookie, "DELETE"));
    expect(again.status).toBe(204);
  });

  it("refuses a rule the commission engine can't use", async () => {
    const c = await company();
    const response = await t.app.request(
      c.rate,
      asUser(c.cookie, "PUT", {
        reward: { type: "percentage", basisPoints: 20_000 },
        duration: { type: "once" },
        initialReward: { basisPoints: 5_000, payments: 1 },
      }),
    );
    expect(response.status).toBe(422);
    const body = (await response.json()) as { problems: string[] };
    expect(body.problems).toEqual(
      expect.arrayContaining([
        "The percentage must be between 0.01% and 100%.",
        "Initial rates require recurring percentage commissions.",
      ]),
    );
    const malformed = await t.app.request(
      c.rate,
      asUser(c.cookie, "PUT", { reward: { type: "percentage" } }),
    );
    expect(malformed.status).toBe(400);
    expect(await t.deps.db.select().from(affiliateCommissionRules)).toEqual([]);
  });

  it("only touches affiliates in the caller's workspace", async () => {
    const mine = await company();
    const theirs = await company();
    const foreign = `/v1/workspaces/${mine.workspaceId}/affiliates/${theirs.affiliateId}/commission`;
    const put = await t.app.request(
      foreign,
      asUser(mine.cookie, "PUT", thirtyPercent),
    );
    expect(put.status).toBe(404);
    const del = await t.app.request(foreign, asUser(mine.cookie, "DELETE"));
    expect(del.status).toBe(404);
    expect(await t.deps.db.select().from(affiliateCommissionRules)).toEqual([]);
  });

  it("lets owners and admins set rates but not members", async () => {
    const c = await company();
    const admin = await addMember(t, {
      workspaceId: c.workspaceId,
      email: "admin@x.test",
      role: "admin",
    });
    const reader = await addMember(t, {
      workspaceId: c.workspaceId,
      email: "reader@x.test",
      role: "member",
    });
    for (const method of ["PUT", "DELETE"]) {
      const response = await t.app.request(
        c.rate,
        asUser(reader, method, method === "PUT" ? thirtyPercent : undefined),
      );
      expect(response.status).toBe(403);
    }
    const byAdmin = await t.app.request(
      c.rate,
      asUser(admin, "PUT", thirtyPercent),
    );
    expect(byAdmin.status).toBe(200);
    const [row] = await t.deps.db
      .select()
      .from(affiliateCommissionRules)
      .where(eq(affiliateCommissionRules.affiliateId, c.affiliateId));
    expect(row?.commissionBasisPoints).toBe(3_000);
    expect((await t.app.request(c.rate, { method: "DELETE" })).status).toBe(
      401,
    );
  });

  it("shows the affiliate the rate they earn in their portal", async () => {
    const c = await company();
    const mine = async () =>
      (
        await parsed(
          t.app.request("/v1/me/memberships", asUser(c.affiliateCookie, "GET")),
          z.object({ memberships: z.array(MembershipJson) }),
        )
      ).memberships[0]?.program.commission;
    expect((await mine())?.reward).toEqual({
      type: "percentage",
      basisPoints: 2_000,
    });
    await t.app.request(c.rate, asUser(c.cookie, "PUT", thirtyPercent));
    expect(await mine()).toEqual(thirtyPercent);
  });
});
