import { affiliates, programs, promotionCodeAssignments, user } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { fakeStripe, permissionError } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  addMember,
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

let active = true;
let livemode = false;
let denied = false;
let calls: string[] = [];
let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({
    stripeClient: fakeStripe((request) => {
      calls.push(request.apiKey);
      if (denied) return permissionError;
      return {
        status: 200,
        body: {
          id: request.path.split("/").at(-1),
          object: "promotion_code",
          active,
          livemode,
          code: "ADA20",
        },
      };
    }),
  });
});
beforeEach(async () => {
  active = true;
  livemode = false;
  denied = false;
  calls = [];
  await resetDatabase(t.databaseUrl);
});
afterAll(() => t.close());

async function owner() {
  const email = `owner-${crypto.randomUUID()}@x.test`;
  const cookie = await signUp(t.app, email);
  const workspaceId = await createWorkspace(
    t.app,
    cookie,
    `ws-${crypto.randomUUID()}`,
  );
  const [person] = await t.deps.db
    .select()
    .from(user)
    .where(eq(user.email, email));
  if (!person) throw new Error("missing user");
  const [program] = await t.deps.db
    .insert(programs)
    .values({
      workspaceId,
      name: "Partners",
      slug: crypto.randomUUID(),
      websiteUrl: "https://example.com",
      commissionType: "percentage",
      commissionBasisPoints: 2000,
    })
    .returning();
  if (!program) throw new Error("missing program");
  const [affiliate] = await t.deps.db
    .insert(affiliates)
    .values({
      workspaceId,
      programId: program.id,
      userId: person.id,
      status: "approved",
    })
    .returning();
  if (!affiliate) throw new Error("missing affiliate");
  await t.deps.stripe.connections.saveKey({
    workspaceId,
    userId: person.id,
    stripeAccountId: `acct_${workspaceId}`,
    livemode: false,
    apiKey: `rk_test_${workspaceId}`,
    eventsCursor: null,
  });
  return {
    cookie,
    workspaceId,
    affiliate,
    base: `/v1/workspaces/${workspaceId}/affiliates/${affiliate.id}/promotion-codes`,
  };
}
const assign = (
  scope: Awaited<ReturnType<typeof owner>>,
  promotionCodeId = "promo_ada",
) =>
  t.app.request(scope.base, asUser(scope.cookie, "POST", { promotionCodeId }));

async function assignmentId(response: Response) {
  const body = z.object({ id: z.uuid() }).parse(await response.json());
  return body.id;
}

describe("promotion code management", () => {
  it("checks Stripe with this workspace's credentials and lists assignment", async () => {
    const scope = await owner();
    const response = await assign(scope);
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      code: "ADA20",
      stripePromotionCodeId: "promo_ada",
      affiliateId: scope.affiliate.id,
      disabledAt: null,
    });
    expect(calls).toEqual([`rk_test_${scope.workspaceId}`]);
    const listed = await t.app.request(scope.base, asUser(scope.cookie, "GET"));
    expect(await listed.json()).toMatchObject({
      assignments: [expect.objectContaining({ code: "ADA20" })],
    });
  });

  it("disables without deleting ownership and prevents reassignment", async () => {
    const scope = await owner();
    const id = await assignmentId(await assign(scope));
    const disabled = await t.app.request(
      `${scope.base}/${id}`,
      asUser(scope.cookie, "DELETE"),
    );
    expect(disabled.status).toBe(204);
    expect((await assign(scope)).status).toBe(409);
    expect(await t.deps.db.select().from(promotionCodeAssignments)).toEqual([
      expect.objectContaining({ id, disabledAt: expect.any(Date) }),
    ]);
  });

  it.each(["inactive", "wrong mode", "missing permission"])(
    "rejects code with %s",
    async (reason) => {
      const scope = await owner();
      active = reason !== "inactive";
      livemode = reason === "wrong mode";
      denied = reason === "missing permission";
      expect((await assign(scope)).status).toBe(409);
      expect(
        await t.deps.db.select().from(promotionCodeAssignments),
      ).toHaveLength(0);
    },
  );

  it("rejects coupon IDs and customer-facing text", async () => {
    const scope = await owner();
    for (const value of ["coupon_ada", "ADA20"])
      expect((await assign(scope, value)).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("rejects pending affiliates", async () => {
    const scope = await owner();
    await t.deps.db
      .update(affiliates)
      .set({ status: "pending" })
      .where(eq(affiliates.id, scope.affiliate.id));
    expect((await assign(scope)).status).toBe(409);
  });

  it("prevents cross-tenant assignment and disabling", async () => {
    const first = await owner();
    const second = await owner();
    const id = await assignmentId(await assign(first));
    const mixed = {
      ...second,
      base: `/v1/workspaces/${second.workspaceId}/affiliates/${first.affiliate.id}/promotion-codes`,
    };
    expect((await assign(mixed)).status).toBe(409);
    expect(
      (
        await t.app.request(
          `${mixed.base}/${id}`,
          asUser(second.cookie, "DELETE"),
        )
      ).status,
    ).toBe(404);
    expect(
      (await t.app.request(first.base, asUser(second.cookie, "GET"))).status,
    ).toBe(404);
  });

  it("allows members to read but reserves changes for owners and admins", async () => {
    const scope = await owner();
    const email = `member-${crypto.randomUUID()}@x.test`;
    const cookie = await addMember(t, {
      workspaceId: scope.workspaceId,
      email,
      role: "member",
    });
    expect(
      (await t.app.request(scope.base, asUser(cookie, "GET"))).status,
    ).toBe(200);
    expect((await assign({ ...scope, cookie })).status).toBe(403);
    expect(
      (
        await t.app.request(
          `${scope.base}/${crypto.randomUUID()}`,
          asUser(cookie, "DELETE"),
        )
      ).status,
    ).toBe(403);
  });

  it("creates only one ownership record for concurrent requests", async () => {
    const scope = await owner();
    const responses = await Promise.all([assign(scope), assign(scope)]);
    expect(responses.map((response) => response.status).sort()).toEqual([
      201, 409,
    ]);
    expect(
      await t.deps.db.select().from(promotionCodeAssignments),
    ).toHaveLength(1);
  });
});
