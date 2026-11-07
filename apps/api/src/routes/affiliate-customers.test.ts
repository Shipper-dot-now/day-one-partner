import { affiliates, programs, referrals, user } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import {
  type FakeResponse,
  fakeStripe,
  permissionError,
} from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  addMember,
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { asUser } from "../test/programs.ts";

const missing = {
  status: 404,
  body: {
    error: {
      type: "invalid_request_error",
      code: "resource_missing",
      message: "No such customer: 'cus_gone'",
    },
  },
};

/** Stripe's answer per customer id; anything else doesn't exist. */
let customers: Record<string, FakeResponse> = {};
let calls: string[] = [];
let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({
    stripeClient: fakeStripe((request) => {
      calls.push(`${request.apiKey} ${request.method} ${request.path}`);
      const id = request.path.split("/").at(-1) ?? "";
      return customers[id] ?? missing;
    }),
  });
});
beforeEach(async () => {
  customers = {
    cus_ada: {
      status: 200,
      body: { id: "cus_ada", object: "customer", livemode: false },
    },
  };
  calls = [];
  await resetDatabase(t.databaseUrl);
});
afterAll(() => t.close());

async function newAffiliate(
  workspaceId: string,
  programId: string,
  input: { name: string; status: "approved" | "pending" },
) {
  const email = `${crypto.randomUUID()}@x.test`;
  await signUp(t.app, email, input.name);
  const [person] = await t.deps.db
    .select()
    .from(user)
    .where(eq(user.email, email));
  if (!person) throw new Error("missing user");
  const [affiliate] = await t.deps.db
    .insert(affiliates)
    .values({ workspaceId, programId, userId: person.id, status: input.status })
    .returning();
  if (!affiliate) throw new Error("missing affiliate");
  return affiliate;
}

/** A workspace with a connected Stripe account and an approved affiliate. */
async function company({ connected = true } = {}) {
  const email = `owner-${crypto.randomUUID()}@x.test`;
  const cookie = await signUp(t.app, email);
  const workspaceId = await createWorkspace(
    t.app,
    cookie,
    `ws-${crypto.randomUUID()}`,
  );
  const [owner] = await t.deps.db
    .select()
    .from(user)
    .where(eq(user.email, email));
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
  if (!owner || !program) throw new Error("missing owner or program");
  if (connected)
    await t.deps.stripe.connections.saveKey({
      workspaceId,
      userId: owner.id,
      stripeAccountId: `acct_${workspaceId}`,
      livemode: false,
      apiKey: `rk_test_${workspaceId}`,
      eventsCursor: null,
    });
  const ada = await newAffiliate(workspaceId, program.id, {
    name: "Ada Lovelace",
    status: "approved",
  });
  return { cookie, workspaceId, owner, program, ada };
}
type Company = Awaited<ReturnType<typeof company>>;

const credit = (
  c: Company,
  affiliateId: string,
  stripeCustomerId: string,
  cookie = c.cookie,
) =>
  t.app.request(
    `/v1/workspaces/${c.workspaceId}/affiliates/${affiliateId}/customers`,
    asUser(cookie, "POST", { stripeCustomerId }),
  );
const allReferrals = () => t.deps.db.select().from(referrals);

describe("crediting a customer by hand", () => {
  it("credits a customer Stripe knows, from now on only", async () => {
    const c = await company();
    const before = Date.now();
    const response = await credit(c, c.ada.id, "cus_ada");
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      affiliateId: c.ada.id,
      stripeCustomerId: "cus_ada",
      livemode: false,
    });
    expect(calls).toEqual([
      `rk_test_${c.workspaceId} GET /v1/customers/cus_ada`,
    ]);
    const [referral] = await allReferrals();
    expect(referral).toMatchObject({
      workspaceId: c.workspaceId,
      programId: c.program.id,
      affiliateId: c.ada.id,
      stripeCustomerId: "cus_ada",
      source: "manual",
      creditedByUserId: c.owner.id,
      clickId: null,
    });
    // Payments before the credit never earn (see earnCommission).
    expect(referral?.referredAt?.getTime()).toBeGreaterThanOrEqual(before);
  });

  it("never moves a customer already credited, and names who has them", async () => {
    const c = await company();
    const grace = await newAffiliate(c.workspaceId, c.program.id, {
      name: "Grace Hopper",
      status: "approved",
    });
    expect((await credit(c, c.ada.id, "cus_ada")).status).toBe(201);
    calls = [];
    const again = await credit(c, grace.id, "cus_ada");
    expect(again.status).toBe(409);
    const body = (await again.json()) as { error: string; problems: string[] };
    expect(body.error).toBe("customer_already_referred");
    expect(body.problems.join(" ")).toContain("Ada Lovelace");
    // Refused before asking Stripe.
    expect(calls).toEqual([]);
    expect((await allReferrals()).map((r) => r.affiliateId)).toEqual([
      c.ada.id,
    ]);
  });

  it("refuses customers Stripe doesn't have in this account and mode", async () => {
    const c = await company();
    customers.cus_deleted = {
      status: 200,
      body: { id: "cus_deleted", object: "customer", deleted: true },
    };
    customers.cus_live = {
      status: 200,
      body: { id: "cus_live", object: "customer", livemode: true },
    };
    for (const id of ["cus_gone", "cus_deleted", "cus_live"]) {
      const response = await credit(c, c.ada.id, id);
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({
        error: "stripe_customer_not_found",
      });
    }
    customers.cus_secret = permissionError;
    expect((await credit(c, c.ada.id, "cus_secret")).status).toBe(422);
    expect((await credit(c, c.ada.id, "not-a-customer")).status).toBe(400);
    expect(await allReferrals()).toEqual([]);
  });

  it("needs an approved affiliate and a connected Stripe account", async () => {
    const c = await company();
    const pending = await newAffiliate(c.workspaceId, c.program.id, {
      name: "Pending Person",
      status: "pending",
    });
    const refused = await credit(c, pending.id, "cus_ada");
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({
      error: "affiliate_not_approved",
    });
    expect(calls).toEqual([]);
    const unconnected = await company({ connected: false });
    const response = await credit(unconnected, unconnected.ada.id, "cus_ada");
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: "stripe_not_connected",
    });
    expect(await allReferrals()).toEqual([]);
  });

  it("is for owners and admins, and only for their own affiliates", async () => {
    const c = await company();
    const member = await addMember(t, {
      workspaceId: c.workspaceId,
      email: `m-${crypto.randomUUID()}@x.test`,
      role: "member",
    });
    expect((await credit(c, c.ada.id, "cus_ada", member)).status).toBe(403);
    const other = await company();
    const elsewhere = await credit(other, c.ada.id, "cus_ada");
    expect(elsewhere.status).toBe(404);
    expect(await allReferrals()).toEqual([]);
  });
});
