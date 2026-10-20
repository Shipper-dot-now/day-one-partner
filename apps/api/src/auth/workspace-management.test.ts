import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { createTestApp, type TestApp, WEB_URL } from "../test/harness.ts";
import { createWorkspaceFixture } from "../test/workspace-fixture.ts";

let t: TestApp;
let owner: string;
let admin: string;
let member: string;
let outsider: string;
let workspaceId: string;
let otherId: string;
let ownerId: string;
let adminId: string;
let memberId: string;
let foreignId: string;

const post = (
  path: string,
  cookie: string,
  body: Record<string, string | { name: string }>,
) =>
  t.app.request(`/api/auth/organization/${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: WEB_URL,
      Cookie: cookie,
    },
    body: JSON.stringify(body),
  });

async function roleOf(id: string) {
  return (
    await t.deps.db.query.member.findFirst({
      where: (table) => eq(table.id, id),
    })
  )?.role;
}

beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(async () => {
  ({
    owner,
    admin,
    member,
    outsider,
    workspaceId,
    otherId,
    ownerId,
    adminId,
    memberId,
    foreignId,
  } = await createWorkspaceFixture(t));
});
afterAll(() => t.close());

it("requires authentication for membership and company changes", async () => {
  for (const [path, body] of [
    [
      "update-member-role",
      { organizationId: workspaceId, memberId, role: "admin" },
    ],
    [
      "remove-member",
      { organizationId: workspaceId, memberIdOrEmail: memberId },
    ],
    ["leave", { organizationId: workspaceId }],
    ["update", { organizationId: workspaceId, data: { name: "Changed" } }],
  ] as const) {
    expect((await post(path, "", body)).status).toBe(401);
  }
});

it("keeps members read-only while admins manage non-owner members", async () => {
  expect(
    (
      await post("update-member-role", member, {
        organizationId: workspaceId,
        memberId: adminId,
        role: "member",
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await post("remove-member", member, {
        organizationId: workspaceId,
        memberIdOrEmail: adminId,
      })
    ).status,
  ).toBe(401);
  expect(
    (
      await post("update", member, {
        organizationId: workspaceId,
        data: { name: "Denied" },
      })
    ).status,
  ).toBe(403);
  expect(await roleOf(adminId)).toBe("admin");
  expect(
    (
      await post("update-member-role", admin, {
        organizationId: workspaceId,
        memberId,
        role: "admin",
      })
    ).status,
  ).toBe(200);
  expect(await roleOf(memberId)).toBe("admin");
  expect(
    (
      await post("remove-member", admin, {
        organizationId: workspaceId,
        memberIdOrEmail: memberId,
      })
    ).status,
  ).toBe(200);
  expect(await roleOf(memberId)).toBeUndefined();
  expect(
    (
      await t.app.request(`/v1/workspaces/${workspaceId}/stripe`, {
        headers: { Cookie: member },
      })
    ).status,
  ).toBe(404);
});

it("reserves owner changes for owners and protects the last owner", async () => {
  expect(
    (
      await post("update-member-role", admin, {
        organizationId: workspaceId,
        memberId,
        role: "owner",
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await post("update-member-role", admin, {
        organizationId: workspaceId,
        memberId: ownerId,
        role: "admin",
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await post("remove-member", admin, {
        organizationId: workspaceId,
        memberIdOrEmail: ownerId,
      })
    ).status,
  ).toBe(400);
  expect(
    (await post("leave", owner, { organizationId: workspaceId })).status,
  ).toBe(400);
  expect(
    (
      await post("update-member-role", owner, {
        organizationId: workspaceId,
        memberId: ownerId,
        role: "admin",
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await post("remove-member", owner, {
        organizationId: workspaceId,
        memberIdOrEmail: ownerId,
      })
    ).status,
  ).toBe(400);
  expect(await roleOf(ownerId)).toBe("owner");
});

it("transfers ownership before the former owner downgrades and leaves", async () => {
  expect(
    (
      await post("update-member-role", owner, {
        organizationId: workspaceId,
        memberId,
        role: "owner",
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await post("update-member-role", owner, {
        organizationId: workspaceId,
        memberId: ownerId,
        role: "member",
      })
    ).status,
  ).toBe(200);
  expect(await roleOf(ownerId)).toBe("member");
  expect(
    (await post("leave", owner, { organizationId: workspaceId })).status,
  ).toBe(200);
  expect(await roleOf(ownerId)).toBeUndefined();
  expect(await roleOf(memberId)).toBe("owner");
  expect(
    (
      await t.app.request(`/v1/workspaces/${workspaceId}/stripe`, {
        headers: { Cookie: owner },
      })
    ).status,
  ).toBe(404);
  const full = await t.app.request(
    `/api/auth/organization/get-full-organization?organizationId=${workspaceId}`,
    { headers: { Cookie: owner } },
  );
  expect(full.ok).toBe(false);
  expect(
    (
      await t.app.request(`/v1/workspaces/${otherId}/stripe`, {
        headers: { Cookie: owner },
      })
    ).status,
  ).toBe(200);
});

it("allows an owner to leave when another owner remains", async () => {
  await post("update-member-role", owner, {
    organizationId: workspaceId,
    memberId,
    role: "owner",
  });
  expect(
    (await post("leave", owner, { organizationId: workspaceId })).status,
  ).toBe(200);
  expect(await roleOf(ownerId)).toBeUndefined();
  expect(await roleOf(memberId)).toBe("owner");
});

it("rejects cross-workspace member ids and outsider mutations", async () => {
  expect(
    (
      await post("update-member-role", owner, {
        organizationId: workspaceId,
        memberId: foreignId,
        role: "admin",
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await post("remove-member", owner, {
        organizationId: workspaceId,
        memberIdOrEmail: foreignId,
      })
    ).status,
  ).toBe(400);
  expect(await roleOf(foreignId)).toBe("member");
  expect(
    (
      await post("update", outsider, {
        organizationId: workspaceId,
        data: { name: "Denied" },
      })
    ).status,
  ).toBe(400);
  expect(
    (await post("leave", outsider, { organizationId: workspaceId })).status,
  ).toBe(400);
  expect(await roleOf(memberId)).toBe("member");
});

it("validates company names and renames only the explicit workspace", async () => {
  await post("set-active", owner, { organizationId: workspaceId });
  for (const name of ["", "   ", "x".repeat(101)]) {
    expect(
      (await post("update", owner, { organizationId: otherId, data: { name } }))
        .status,
    ).toBe(400);
  }
  const renamed = await post("update", owner, {
    organizationId: otherId,
    data: { name: " Second Company " },
  });
  expect(renamed.status).toBe(200);
  expect(await renamed.json()).toMatchObject({
    id: otherId,
    name: "Second Company",
  });
  const first = await t.deps.db.query.organization.findFirst({
    where: (table) => eq(table.id, workspaceId),
  });
  expect(first?.name).toBe("first");
  expect(
    (
      await post("update", admin, {
        organizationId: workspaceId,
        data: { name: "Admin Company" },
      })
    ).status,
  ).toBe(200);
});
