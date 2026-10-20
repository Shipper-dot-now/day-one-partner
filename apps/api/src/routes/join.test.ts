import { resetDatabase } from "@dop/db/testing";
import { z } from "@hono/zod-openapi";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  AffiliateJson,
  MembershipJson,
  ProgramJson,
} from "../programs/json.ts";
import {
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { asUser, newProgram, parsed } from "../test/programs.ts";

const AffiliatesJson = z.object({ affiliates: z.array(AffiliateJson) });
const MembershipsJson = z.object({ memberships: z.array(MembershipJson) });

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

/** A company with one program; returns what tests need to act as it. */
async function company(settings: Record<string, unknown> = {}) {
  const cookie = await signUp(t.app, `owner-${crypto.randomUUID()}@x.test`);
  const workspaceId = await createWorkspace(
    t.app,
    cookie,
    `ws-${crypto.randomUUID()}`,
  );
  const program = await parsed(
    t.app.request(
      `/v1/workspaces/${workspaceId}/programs`,
      asUser(cookie, "POST", newProgram(settings)),
    ),
    ProgramJson,
  );
  return { cookie, workspaceId, program };
}

function apply(cookie: string, slug: string, note?: string) {
  return t.app.request(
    `/v1/programs/${slug}/applications`,
    asUser(cookie, "POST", note === undefined ? {} : { note }),
  );
}

async function affiliatesOf(c: Awaited<ReturnType<typeof company>>) {
  const res = await t.app.request(
    `/v1/workspaces/${c.workspaceId}/programs/${c.program.id}/affiliates`,
    asUser(c.cookie, "GET"),
  );
  return (await parsed(res, AffiliatesJson)).affiliates;
}

/** The program's newest affiliate; fails the test if there's none. */
async function firstAffiliate(c: Awaited<ReturnType<typeof company>>) {
  const [first] = await affiliatesOf(c);
  if (!first) throw new Error("expected an affiliate");
  return first;
}

function decide(
  c: Awaited<ReturnType<typeof company>>,
  id: string,
  decision: string,
) {
  return t.app.request(
    `/v1/workspaces/${c.workspaceId}/affiliates/${id}/decision`,
    asUser(c.cookie, "POST", { decision }),
  );
}

describe("the public sign-up page", () => {
  it("shows the program and its commission", async () => {
    const { program } = await company();
    const res = await t.app.request(`/v1/programs/${program.slug}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      name: "Acme Partners",
      approval: "manual",
      commission: program.commission,
    });
  });

  it("is 404 for unknown programs", async () => {
    expect((await t.app.request("/v1/programs/nope")).status).toBe(404);
  });
});

describe("applying", () => {
  it("needs a signed-in user", async () => {
    const { program } = await company();
    const res = await t.app.request(
      `/v1/programs/${program.slug}/applications`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      },
    );
    expect(res.status).toBe(401);
  });

  it("waits for approval, without links, on a manual program", async () => {
    const { program } = await company();
    const cookie = await signUp(t.app, "ada@x.test", "Ada Lovelace");
    const res = await apply(cookie, program.slug, "I write about SaaS");
    expect(await res.json()).toMatchObject({ status: "pending", links: [] });
  });

  it("approves at once on an auto program and hands out a link", async () => {
    const { program } = await company({ approval: "auto" });
    const cookie = await signUp(t.app, "ada@x.test", "Ada Lovelace");
    const membership = await parsed(
      apply(cookie, program.slug),
      MembershipJson,
    );
    expect(membership.status).toBe("approved");
    expect(membership.links).toEqual([
      { code: "ada-lovelace", url: "https://acme.example/?via=ada-lovelace" },
    ]);
  });

  it("is idempotent: applying twice keeps one membership", async () => {
    const { program } = await company();
    const cookie = await signUp(t.app, "ada@x.test", "Ada Lovelace");
    const first = await parsed(apply(cookie, program.slug), MembershipJson);
    const second = await parsed(apply(cookie, program.slug), MembershipJson);
    expect(second.id).toBe(first.id);
  });

  it("gives people with the same name different codes", async () => {
    const c = await company({ approval: "auto" });
    for (const email of ["a@x.test", "b@x.test", "c@x.test"]) {
      await apply(await signUp(t.app, email, "Sam Lee"), c.program.slug);
    }
    const codes = (await affiliatesOf(c)).flatMap(
      (a: { codes: string[] }) => a.codes,
    );
    expect(codes.sort()).toEqual(["sam-lee", "sam-lee-2", "sam-lee-3"]);
  });
});

describe("the company's decision", () => {
  it("approves an applicant, who then gets their link", async () => {
    const c = await company();
    const cookie = await signUp(t.app, "ada@x.test", "Ada Lovelace");
    await apply(cookie, c.program.slug, "I write about SaaS");
    const applicant = await firstAffiliate(c);
    expect(applicant).toMatchObject({
      name: "Ada Lovelace",
      email: "ada@x.test",
      status: "pending",
      applicationNote: "I write about SaaS",
    });

    expect((await decide(c, applicant.id, "approve")).status).toBe(204);
    const mine = await parsed(
      t.app.request("/v1/me/memberships", asUser(cookie, "GET")),
      MembershipsJson,
    );
    expect(mine.memberships[0]).toMatchObject({
      status: "approved",
      program: {
        companyName: expect.any(String),
        slug: c.program.slug,
        websiteUrl: c.program.websiteUrl,
      },
      links: [{ code: "ada-lovelace" }],
    });
  });

  it("refuses decisions that don't fit the status", async () => {
    const c = await company({ approval: "auto" });
    await apply(await signUp(t.app, "ada@x.test"), c.program.slug);
    const affiliate = await firstAffiliate(c);
    const res = await decide(c, affiliate.id, "reject");
    expect(res.status).toBe(409);
    expect((await decide(c, affiliate.id, "suspend")).status).toBe(204);
  });

  it("can't decide on another workspace's affiliates", async () => {
    const theirs = await company({ approval: "auto" });
    await apply(await signUp(t.app, "ada@x.test"), theirs.program.slug);
    const affiliate = await firstAffiliate(theirs);
    const mine = await company();
    expect((await decide(mine, affiliate.id, "suspend")).status).toBe(404);
  });
});
