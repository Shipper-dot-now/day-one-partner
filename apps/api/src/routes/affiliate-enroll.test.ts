import { affiliates, embedIdentities } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { asUser, newProgram } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

type Enrolled = {
  id: string;
  status: string;
  code: string | null;
  link: string | null;
};

async function company() {
  const cookie = await signUp(t.app, `owner-${crypto.randomUUID()}@x.test`);
  const workspaceId = await createWorkspace(
    t.app,
    cookie,
    `ws-${crypto.randomUUID()}`,
  );
  const created = await t.app.request(
    `/v1/workspaces/${workspaceId}/programs`,
    asUser(cookie, "POST", newProgram({ approval: "manual" })),
  );
  const program = (await created.json()) as { id: string };
  const path = `/v1/workspaces/${workspaceId}/programs/${program.id}/affiliates`;
  const enroll = (body: unknown, as = cookie) =>
    t.app.request(path, asUser(as, "POST", body));
  return { cookie, workspaceId, path, enroll };
}

const jane = { externalId: "user_1", email: "Jane@Example.com", name: "Jane" };

it("makes a customer an approved affiliate with a link, once", async () => {
  const c = await company();
  const first = await c.enroll(jane);
  expect(first.status).toBe(200);
  const enrolled = (await first.json()) as Enrolled;
  expect(enrolled).toMatchObject({ status: "approved", code: "jane" });
  expect(enrolled.link).toMatch(/\?via=jane$/);

  // The same customer again, even with a new email, is the same affiliate.
  const again = await c.enroll({ ...jane, email: "jane@new.example" });
  expect(await again.json()).toEqual(enrolled);
  expect(await t.deps.db.select().from(affiliates)).toHaveLength(1);
  expect(await t.deps.db.select().from(embedIdentities)).toHaveLength(1);
});

it("gives a customer without a name one from their email", async () => {
  const c = await company();
  const res = await c.enroll({ externalId: "user_2", email: "sam@x.example" });
  expect(await res.json()).toMatchObject({ status: "approved", code: "sam" });
});

it("keeps a suspended affiliate suspended, with no link", async () => {
  const c = await company();
  const { id } = (await (await c.enroll(jane)).json()) as Enrolled;
  const suspend = await t.app.request(
    `/v1/workspaces/${c.workspaceId}/affiliates/${id}/decision`,
    asUser(c.cookie, "POST", { decision: "suspend" }),
  );
  expect(suspend.status).toBe(204);
  expect(await (await c.enroll(jane)).json()).toEqual({
    id,
    status: "suspended",
    code: null,
    link: null,
  });
});

it("refuses a bad request, a stranger and another company's program", async () => {
  const c = await company();
  expect((await c.enroll({ ...jane, email: "not-an-email" })).status).toBe(400);
  expect((await c.enroll({ email: jane.email })).status).toBe(400);
  expect(
    (await t.app.request(c.path, { method: "POST", body: "{}" })).status,
  ).toBe(401);
  const other = await company();
  expect((await c.enroll(jane, other.cookie)).status).toBe(404);
  expect(await t.deps.db.select().from(affiliates)).toHaveLength(0);
});
