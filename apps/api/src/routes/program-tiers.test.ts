import { affiliateCommissionRules, affiliates, referrals, user } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { z } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ErrorBody } from "../lib/openapi.ts";
import {
  MembershipJson,
  ProgramJson,
  ProgramSummaryJson,
} from "../programs/json.ts";
import {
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

const tiers = [
  { customers: 5, basisPoints: 2_500 },
  { customers: 20, basisPoints: 3_000 },
];
const flat = {
  reward: { type: "flat", amount: { amount: "500", currency: "USD" } },
  duration: { type: "once" },
};

async function owner() {
  const cookie = await signUp(t.app, `owner-${crypto.randomUUID()}@x.test`);
  const workspaceId = await createWorkspace(
    t.app,
    cookie,
    `ws-${crypto.randomUUID()}`,
  );
  return {
    cookie,
    workspaceId,
    base: `/v1/workspaces/${workspaceId}/programs`,
  };
}

function tiered(cookie: string, base: string) {
  return parsed(
    t.app.request(
      base,
      asUser(cookie, "POST", newProgram({ commissionTiers: tiers })),
    ),
    ProgramJson,
  );
}

describe("performance tiers", () => {
  it("are none by default, and saved and listed when given", async () => {
    const { cookie, base } = await owner();
    const plain = await parsed(
      t.app.request(base, asUser(cookie, "POST", newProgram())),
      ProgramJson,
    );
    expect(plain.commissionTiers).toBeNull();

    const created = await tiered(cookie, base);
    expect(created.commissionTiers).toEqual(tiers);
    const list = await parsed(
      t.app.request(base, asUser(cookie, "GET")),
      z.object({ programs: z.array(ProgramSummaryJson) }),
    );
    expect(list.programs.map((p) => p.commissionTiers)).toEqual([null, tiers]);
  });

  it("can be changed and removed", async () => {
    const { cookie, base } = await owner();
    const created = await tiered(cookie, base);
    const path = `${base}/${created.id}`;
    const changed = await parsed(
      t.app.request(
        path,
        asUser(cookie, "PATCH", {
          commissionTiers: [{ customers: 3, basisPoints: 4_000 }],
        }),
      ),
      ProgramJson,
    );
    expect(changed.commissionTiers).toEqual([
      { customers: 3, basisPoints: 4_000 },
    ]);
    // Other changes leave them alone.
    const renamed = await parsed(
      t.app.request(path, asUser(cookie, "PATCH", { name: "Renamed" })),
      ProgramJson,
    );
    expect(renamed.commissionTiers).toEqual(changed.commissionTiers);
    const removed = await parsed(
      t.app.request(
        path,
        asUser(cookie, "PATCH", { commission: flat, commissionTiers: null }),
      ),
      ProgramJson,
    );
    expect(removed.commissionTiers).toBeNull();
  });

  it.each([
    [
      "a flat commission",
      { commission: flat, commissionTiers: tiers },
      "Performance tiers require a percentage commission.",
    ],
    [
      "unsorted tiers",
      { commissionTiers: [...tiers].reverse() },
      "List tiers from fewest paying customers to most, each at a different number.",
    ],
    [
      "duplicate tiers",
      {
        commissionTiers: [
          { customers: 5, basisPoints: 2_500 },
          { customers: 5, basisPoints: 3_000 },
        ],
      },
      "List tiers from fewest paying customers to most, each at a different number.",
    ],
    [
      "a bad percentage",
      { commissionTiers: [{ customers: 5, basisPoints: 10_001 }] },
      "A tier's percentage must be between 0.01% and 100%.",
    ],
    [
      "no tiers in the list",
      { commissionTiers: [] },
      "A program has 1 to 10 tiers.",
    ],
  ])("refuses %s on create", async (_, body, problem) => {
    const { cookie, base } = await owner();
    const res = await t.app.request(
      base,
      asUser(cookie, "POST", newProgram(body)),
    );
    expect(res.status).toBe(422);
    expect((await parsed(res, ErrorBody)).problems).toEqual([problem]);
  });

  it("refuses a change that would leave tiers on a flat commission", async () => {
    const { cookie, base } = await owner();
    const created = await tiered(cookie, base);
    const path = `${base}/${created.id}`;
    const res = await t.app.request(
      path,
      asUser(cookie, "PATCH", { commission: flat }),
    );
    expect(res.status).toBe(422);
    expect((await parsed(res, ErrorBody)).problems).toEqual([
      "Performance tiers require a percentage commission.",
    ]);

    const plain = await parsed(
      t.app.request(base, asUser(cookie, "POST", newProgram())),
      ProgramJson,
    );
    await t.app.request(
      `${base}/${plain.id}`,
      asUser(cookie, "PATCH", { commission: flat }),
    );
    const tiersOnFlat = await t.app.request(
      `${base}/${plain.id}`,
      asUser(cookie, "PATCH", { commissionTiers: tiers }),
    );
    expect(tiersOnFlat.status).toBe(422);
  });
});

describe("an affiliate's view of tiers", () => {
  async function member() {
    const { cookie, workspaceId, base } = await owner();
    const program = await tiered(cookie, base);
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
    return { workspaceId, program, affiliate, affiliateCookie };
  }
  const mine = async (cookie: string) =>
    (
      await parsed(
        t.app.request("/v1/me/memberships", asUser(cookie, "GET")),
        z.object({ memberships: z.array(MembershipJson) }),
      )
    ).memberships[0];

  it("shows the program's tiers and their paying customers", async () => {
    const m = await member();
    await t.deps.db.insert(referrals).values({
      workspaceId: m.workspaceId,
      programId: m.program.id,
      affiliateId: m.affiliate.id,
      livemode: t.deps.stripe.livemode,
      stripeCustomerId: "cus_imported",
      source: "import",
      importedFirstPaidAt: new Date("2026-01-01T00:00:00Z"),
    });
    const membership = await mine(m.affiliateCookie);
    expect(membership?.program.commissionTiers).toEqual(tiers);
    expect(membership?.payingCustomers).toBe(1);
  });

  it("shows none under a custom rate, which replaces them", async () => {
    const m = await member();
    await t.deps.db.insert(affiliateCommissionRules).values({
      workspaceId: m.workspaceId,
      affiliateId: m.affiliate.id,
      commissionType: "percentage",
      commissionBasisPoints: 4_000,
      commissionDuration: "lifetime",
    });
    const membership = await mine(m.affiliateCookie);
    expect(membership?.program.commissionTiers).toBeNull();
    expect(membership?.payingCustomers).toBeNull();
  });
});
