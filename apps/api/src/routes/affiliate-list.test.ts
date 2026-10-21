import { affiliates, referralCodes, user } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AffiliatePageJson, ProgramJson } from "../programs/json.ts";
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
  return {
    cookie,
    workspaceId,
    programId: program.id,
    url: `/v1/workspaces/${workspaceId}/programs/${program.id}/affiliates`,
  };
}

type Company = Awaited<ReturnType<typeof company>>;
async function promoter(
  c: Company,
  name: string,
  status: "pending" | "approved" | "rejected" | "suspended" = "pending",
) {
  const userId = crypto.randomUUID();
  await t.deps.db
    .insert(user)
    .values({ id: userId, name, email: `${userId}@x.test` });
  const [row] = await t.deps.db
    .insert(affiliates)
    .values({
      workspaceId: c.workspaceId,
      programId: c.programId,
      userId,
      status,
      appliedAt: new Date("2026-01-01T00:00:00Z"),
    })
    .returning();
  if (!row) throw new Error("No affiliate");
  return row;
}
const page = (c: Company, query = "", cookie = c.cookie) =>
  parsed(
    t.app.request(`${c.url}${query}`, asUser(cookie, "GET")),
    AffiliatePageJson,
  );

describe("affiliate search and pagination", () => {
  it("searches names/emails case-insensitively and combines status with search", async () => {
    const c = await company();
    const ada = await promoter(c, "Ada Lovelace", "approved");
    await promoter(c, "ADA Byron", "suspended");
    await promoter(c, "Grace Hopper");
    await t.deps.db
      .insert(referralCodes)
      .values({ workspaceId: c.workspaceId, affiliateId: ada.id, code: "ada" });
    const result = await page(c, "?search=%20aDa%20&status=approved");
    expect(result).toMatchObject({ total: 1, pending: 1, nextBefore: null });
    expect(result.affiliates).toMatchObject([{ id: ada.id, codes: ["ada"] }]);
    expect((await page(c, `?search=${ada.userId.toUpperCase()}`)).total).toBe(
      1,
    );
    expect((await page(c, "?search=nobody")).affiliates).toEqual([]);
    expect((await page(c, "?status=rejected")).total).toBe(0);
  });

  it("treats SQL wildcard characters as literal text", async () => {
    const c = await company();
    await promoter(c, "Ada_100%");
    await promoter(c, "AdaX1000");
    expect((await page(c, "?search=_100%25")).total).toBe(1);
    expect((await page(c, "?search=%27%20OR%201%3D1--")).total).toBe(0);
  });

  it("pages tied dates without duplicates and reports no extra final page", async () => {
    const c = await company();
    for (const name of ["One", "Two", "Three", "Four"]) await promoter(c, name);
    const first = await page(c, "?limit=2");
    const second = await page(c, `?limit=2&before=${first.nextBefore}`);
    expect(first.total).toBe(4);
    expect(second.total).toBe(4);
    expect(second.affiliates).toHaveLength(2);
    expect(second.nextBefore).toBeNull();
    const ids = [...first.affiliates, ...second.affiliates].map(
      (row) => row.id,
    );
    expect(new Set(ids).size).toBe(4);
    expect(ids).toEqual([...ids].sort().reverse());
  });

  it("scopes results, counts and cursors to workspace and program", async () => {
    const c = await company();
    await promoter(c, "Mine");
    const other = await company();
    const foreign = await promoter(other, "Theirs");
    expect((await page(c)).total).toBe(1);
    expect((await page(c, `?before=${foreign.id}`)).affiliates).toEqual([]);
    const result = await t.app.request(`${other.url}`, asUser(c.cookie, "GET"));
    expect(result.status).toBe(404);
    const secondProgram = await parsed(
      t.app.request(
        `/v1/workspaces/${c.workspaceId}/programs`,
        asUser(c.cookie, "POST", newProgram()),
      ),
      ProgramJson,
    );
    expect(
      (await page({ ...c, url: c.url.replace(c.programId, secondProgram.id) }))
        .total,
    ).toBe(0);
  });

  it("allows workspace readers but rejects anonymous requests and invalid queries", async () => {
    const c = await company();
    await promoter(c, "Mine");
    const member = await addMember(t, {
      workspaceId: c.workspaceId,
      email: "reader@x.test",
      role: "member",
    });
    expect((await page(c, "", member)).total).toBe(1);
    expect((await t.app.request(c.url)).status).toBe(401);
    for (const query of [
      "limit=0",
      "limit=101",
      "before=invalid",
      "status=bad",
      `search=${"a".repeat(201)}`,
    ]) {
      expect(
        (await t.app.request(`${c.url}?${query}`, asUser(c.cookie, "GET")))
          .status,
      ).toBe(400);
    }
  });
});
