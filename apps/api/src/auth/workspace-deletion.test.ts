import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createTestApp, type TestApp, WEB_URL } from "../test/harness.ts";
import { createWorkspaceFixture } from "../test/workspace-fixture.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(() => t.close());

it("never deletes a workspace, even for its owner", async () => {
  const { owner, workspaceId } = await createWorkspaceFixture(t);
  const response = await t.app.request("/api/auth/organization/delete", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: WEB_URL,
      Cookie: owner,
    },
    body: JSON.stringify({ organizationId: workspaceId }),
  });
  expect(response.ok).toBe(false);
  const workspace = await t.deps.db.query.organization.findFirst({
    where: (table) => eq(table.id, workspaceId),
  });
  expect(workspace?.id).toBe(workspaceId);
  const members = await t.deps.db.query.member.findMany({
    where: (table) => eq(table.organizationId, workspaceId),
  });
  expect(members.length).toBeGreaterThan(0);
});
