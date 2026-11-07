import { affiliates, user } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { z } from "@hono/zod-openapi";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ErrorBody } from "../lib/openapi.ts";
import { ProgramJson, ProgramSummaryJson } from "../programs/json.ts";
import {
  addMember,
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
  WEB_URL,
} from "../test/harness.ts";
import { asUser, newProgram, parsed } from "../test/programs.ts";

const ProgramsJson = z.object({ programs: z.array(ProgramSummaryJson) });

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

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

describe("creating a program", () => {
  it("starts a program with sensible defaults and a public sign-up link", async () => {
    const { cookie, base } = await owner();
    const body = newProgram({ slug: "acme" });

    const res = await t.app.request(base, asUser(cookie, "POST", body));
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      name: "Acme Partners",
      slug: "acme",
      approval: "manual",
      attribution: "last_click",
      cookieDays: 60,
      holdDays: 30,
      commission: body.commission,
      signupUrl: `${WEB_URL}/join/acme`,
    });

    const list = await t.app.request(base, asUser(cookie, "GET"));
    expect((await parsed(list, ProgramsJson)).programs).toHaveLength(1);
  });

  it("stores flat commissions exactly, as minor units", async () => {
    const { cookie, base } = await owner();
    const commission = {
      reward: {
        type: "flat",
        amount: { amount: "9007199254740993", currency: "USD" },
      },
      duration: { type: "once" },
    };
    const res = await t.app.request(
      base,
      asUser(cookie, "POST", newProgram({ commission })),
    );
    expect((await parsed(res, ProgramJson)).commission).toEqual(commission);
  });

  it("refuses a sign-up address another program already uses", async () => {
    const first = await owner();
    const second = await owner();
    await t.app.request(
      first.base,
      asUser(first.cookie, "POST", newProgram({ slug: "taken" })),
    );
    const res = await t.app.request(
      second.base,
      asUser(second.cookie, "POST", newProgram({ slug: "taken" })),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "slug_taken" });
  });

  it("explains a commission rule it can't use", async () => {
    const { cookie, base } = await owner();
    const res = await t.app.request(
      base,
      asUser(
        cookie,
        "POST",
        newProgram({
          commission: {
            reward: { type: "percentage", basisPoints: 0 },
            duration: { type: "once" },
          },
        }),
      ),
    );
    expect(res.status).toBe(422);
    expect((await parsed(res, ErrorBody)).problems).toEqual([
      "The percentage must be between 0.01% and 100%.",
    ]);
  });

  it("lists how many affiliates each program has", async () => {
    const { cookie, workspaceId, base } = await owner();
    await t.app.request(
      base,
      asUser(cookie, "POST", newProgram({ slug: "starter" })),
    );
    const created = await t.app.request(
      base,
      asUser(cookie, "POST", newProgram({ slug: "imported" })),
    );
    const imported = await parsed(created, ProgramJson);
    const [person] = await t.deps.db.select({ id: user.id }).from(user);
    if (!person) throw new Error("Expected a user");
    await t.deps.db.insert(affiliates).values({
      workspaceId,
      programId: imported.id,
      userId: person.id,
      status: "approved",
    });
    const list = await t.app.request(base, asUser(cookie, "GET"));
    expect(
      (await parsed(list, ProgramsJson)).programs.map((p) => [
        p.slug,
        p.affiliates,
      ]),
    ).toEqual([
      ["starter", 0],
      ["imported", 1],
    ]);
  });

  it("lets members see programs but not create them", async () => {
    const { workspaceId, base } = await owner();
    const cookie = await addMember(t, {
      workspaceId,
      email: "member@x.test",
      role: "member",
    });
    expect((await t.app.request(base, asUser(cookie, "GET"))).status).toBe(200);
    const res = await t.app.request(base, asUser(cookie, "POST", newProgram()));
    expect(res.status).toBe(403);
  });
});

describe("changing a program", () => {
  it("updates only the settings sent", async () => {
    const { cookie, base } = await owner();
    const created = await parsed(
      t.app.request(base, asUser(cookie, "POST", newProgram())),
      ProgramJson,
    );

    const res = await t.app.request(
      `${base}/${created.id}`,
      asUser(cookie, "PATCH", {
        approval: "auto",
        commission: {
          reward: { type: "percentage", basisPoints: 3_000 },
          duration: { type: "lifetime" },
        },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      name: created.name,
      approval: "auto",
      commission: { duration: { type: "lifetime" } },
    });
  });

  it("refuses a slug that belongs to another program", async () => {
    const { cookie, base } = await owner();
    await t.app.request(
      base,
      asUser(cookie, "POST", newProgram({ slug: "one" })),
    );
    const two = await parsed(
      t.app.request(base, asUser(cookie, "POST", newProgram({ slug: "two" }))),
      ProgramJson,
    );
    const res = await t.app.request(
      `${base}/${two.id}`,
      asUser(cookie, "PATCH", { slug: "one" }),
    );
    expect(res.status).toBe(409);
  });

  it("can't reach another workspace's program", async () => {
    const mine = await owner();
    const theirs = await owner();
    const program = await parsed(
      t.app.request(theirs.base, asUser(theirs.cookie, "POST", newProgram())),
      ProgramJson,
    );
    const res = await t.app.request(
      `${mine.base}/${program.id}`,
      asUser(mine.cookie, "PATCH", { name: "Hijacked" }),
    );
    expect(res.status).toBe(404);
  });
});

describe("the discount for referred customers", () => {
  it("is off by default, and can be set and cleared", async () => {
    const { cookie, base } = await owner();
    const created = await parsed(
      t.app.request(base, asUser(cookie, "POST", newProgram())),
      ProgramJson,
    );
    expect(created.customerCouponId).toBeNull();
    const path = `${base}/${created.id}`;
    const set = await parsed(
      t.app.request(
        path,
        asUser(cookie, "PATCH", { customerCouponId: "WELCOME10" }),
      ),
      ProgramJson,
    );
    expect(set.customerCouponId).toBe("WELCOME10");
    const cleared = await parsed(
      t.app.request(path, asUser(cookie, "PATCH", { customerCouponId: null })),
      ProgramJson,
    );
    expect(cleared.customerCouponId).toBeNull();
  });

  it("refuses something that isn't a Stripe coupon ID", async () => {
    const { cookie, base } = await owner();
    const response = await t.app.request(
      base,
      asUser(cookie, "POST", newProgram({ customerCouponId: "not a coupon!" })),
    );
    expect(response.status).toBe(400);
  });
});

describe("reading one program", () => {
  it("returns it with its affiliate count, to members too, and only in its workspace", async () => {
    const { cookie, workspaceId, base } = await owner();
    const created = await parsed(
      t.app.request(base, asUser(cookie, "POST", newProgram())),
      ProgramJson,
    );
    const member = await addMember(t, {
      workspaceId,
      email: `member-${crypto.randomUUID()}@x.test`,
      role: "member",
    });
    const read = await parsed(
      t.app.request(`${base}/${created.id}`, asUser(member, "GET")),
      ProgramSummaryJson,
    );
    expect(read).toEqual({ ...created, affiliates: 0 });

    const other = await owner();
    const foreign = await t.app.request(
      `${other.base}/${created.id}`,
      asUser(other.cookie, "GET"),
    );
    expect(foreign.status).toBe(404);
    expect(await parsed(foreign, ErrorBody)).toEqual({
      error: "program_not_found",
    });
  });
});
