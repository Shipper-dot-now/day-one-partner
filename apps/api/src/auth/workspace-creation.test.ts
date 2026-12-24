import { authTables } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { AppDeps } from "../context.ts";
import { ProgramJson } from "../programs/json.ts";
import {
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { asUser, newProgram, parsed } from "../test/programs.ts";

const Creation = z.object({
  allowed: z.boolean(),
  reason: z.string().nullable(),
});

/** One test app with this rule, on an empty database for each test. */
function appWith(workspaceCreation: AppDeps["workspaceCreation"]) {
  const holder: { t?: TestApp } = {};
  beforeAll(async () => {
    holder.t = await createTestApp({ workspaceCreation });
  });
  beforeEach(async () => {
    const t = app();
    t.sentEmails.length = 0;
    await resetDatabase(t.databaseUrl);
  });
  afterAll(() => app().close());
  function app() {
    if (!holder.t) throw new Error("The test app isn't up yet");
    return holder.t;
  }
  return app;
}

const create = (t: TestApp, cookie: string, slug: string) =>
  t.app.request(
    "/api/auth/organization/create",
    asUser(cookie, "POST", { name: slug, slug }),
  );

const canCreate = (t: TestApp, cookie: string) =>
  parsed(
    t.app.request("/v1/me/workspace-creation", asUser(cookie, "GET")),
    Creation,
  );

const workspaceCount = (t: TestApp) =>
  t.deps.db.$count(authTables.organization);

describe("first-only", () => {
  const app = appWith({ mode: "first-only" });

  it("lets the first person create the workspace and refuses everyone after", async () => {
    const t = app();
    const owner = await signUp(t.app, "owner@example.test");
    expect(await canCreate(t, owner)).toEqual({ allowed: true, reason: null });
    await createWorkspace(t.app, owner, "acme");

    const second = await signUp(t.app, "second@example.test");
    for (const cookie of [second, owner]) {
      const refused = await create(t, cookie, "another");
      expect(refused.status).toBe(403);
      expect(await refused.text()).toContain("already has its workspace");
      expect((await canCreate(t, cookie)).allowed).toBe(false);
    }
    expect(await workspaceCount(t)).toBe(1);
  });

  it("makes one workspace when several people create it at once", async () => {
    const t = app();
    const cookies: string[] = [];
    for (const n of [1, 2, 3, 4]) {
      cookies.push(await signUp(t.app, `racer-${n}@example.test`));
    }
    const answers = await Promise.all(
      cookies.map((cookie, n) => create(t, cookie, `race-${n}`)),
    );
    expect(answers.filter((answer) => answer.ok)).toHaveLength(1);
    expect(await workspaceCount(t)).toBe(1);
    expect(await t.deps.db.$count(authTables.member)).toBe(1);
  });

  it("still lets teammates in by invitation", async () => {
    const t = app();
    const owner = await signUp(t.app, "owner@example.test");
    const organizationId = await createWorkspace(t.app, owner, "acme");
    const email = "teammate@example.test";
    const invite = await t.app.request(
      "/api/auth/organization/invite-member",
      asUser(owner, "POST", { email, role: "member", organizationId }),
    );
    expect(invite.status).toBe(200);
    const invitationId = t.sentEmails
      .find((sent) => sent.to === email)
      ?.text.match(/\/invitations\/([\w-]+)/)?.[1];

    const teammate = await signUp(t.app, email);
    const accepted = await t.app.request(
      "/api/auth/organization/accept-invitation",
      asUser(teammate, "POST", { invitationId }),
    );
    expect(accepted.status).toBe(200);
    expect(await t.deps.db.$count(authTables.member)).toBe(2);
  });

  it("still lets affiliates sign up and join a program", async () => {
    const t = app();
    const owner = await signUp(t.app, "owner@example.test");
    const workspaceId = await createWorkspace(t.app, owner, "acme");
    const program = await parsed(
      t.app.request(
        `/v1/workspaces/${workspaceId}/programs`,
        asUser(owner, "POST", newProgram()),
      ),
      ProgramJson,
    );
    const affiliate = await signUp(t.app, "affiliate@example.test");
    const applied = await t.app.request(
      `/v1/programs/${program.slug}/applications`,
      asUser(affiliate, "POST", {}),
    );
    expect(applied.ok).toBe(true);
  });
});

describe("allowlist", () => {
  const app = appWith({
    mode: "allowlist",
    emails: new Set(["boss@example.test"]),
  });

  it("lets only listed people create workspaces, as many as they like", async () => {
    const t = app();
    const boss = await signUp(t.app, "Boss@Example.test");
    await createWorkspace(t.app, boss, "one");
    await createWorkspace(t.app, boss, "two");
    expect((await canCreate(t, boss)).allowed).toBe(true);

    const other = await signUp(t.app, "other@example.test");
    const refused = await create(t, other, "three");
    expect(refused.status).toBe(403);
    expect(await refused.text()).toContain("isn't on the list");
    expect((await canCreate(t, other)).allowed).toBe(false);
    expect(await workspaceCount(t)).toBe(2);
  });
});

describe("open", () => {
  const app = appWith({ mode: "open" });

  it("lets anyone with a confirmed email create a workspace", async () => {
    const t = app();
    await createWorkspace(t.app, await signUp(t.app, "a@example.test"), "a");
    const second = await signUp(t.app, "b@example.test");
    expect(await canCreate(t, second)).toEqual({ allowed: true, reason: null });
    await createWorkspace(t.app, second, "b");
    expect(await workspaceCount(t)).toBe(2);
  });

  it("asks for a session", async () => {
    const res = await app().app.request("/v1/me/workspace-creation");
    expect(res.status).toBe(401);
  });
});
