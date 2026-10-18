import { randomUUID } from "node:crypto";
import { authTables } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { and, eq } from "drizzle-orm";
import { createWorkspace, signUp, type TestApp } from "./harness.ts";

async function membership(
  t: TestApp,
  values: { email: string; organizationId: string; role: string },
) {
  const user = await t.deps.db.query.user.findFirst({
    where: (table) => eq(table.email, values.email),
  });
  if (!user) throw new Error("Fixture user missing");
  const id = randomUUID();
  await t.deps.db.insert(authTables.member).values({
    id,
    userId: user.id,
    organizationId: values.organizationId,
    role: values.role,
    createdAt: new Date(),
  });
  return id;
}

/** Real users and two workspaces; grants mirror accepted invitations. */
export async function createWorkspaceFixture(t: TestApp) {
  await resetDatabase(t.databaseUrl);
  const owner = await signUp(t.app, "owner@example.test");
  const admin = await signUp(t.app, "admin@example.test");
  const member = await signUp(t.app, "member@example.test");
  const outsider = await signUp(t.app, "outsider@example.test");
  const workspaceId = await createWorkspace(t.app, owner, "first");
  const otherId = await createWorkspace(t.app, owner, "second");
  const adminId = await membership(t, {
    email: "admin@example.test",
    organizationId: workspaceId,
    role: "admin",
  });
  const memberId = await membership(t, {
    email: "member@example.test",
    organizationId: workspaceId,
    role: "member",
  });
  const foreignId = await membership(t, {
    email: "outsider@example.test",
    organizationId: otherId,
    role: "member",
  });
  const firstOwner = await t.deps.db.query.member.findFirst({
    where: (table) =>
      and(eq(table.organizationId, workspaceId), eq(table.role, "owner")),
  });
  if (!firstOwner) throw new Error("Owner missing");
  return {
    owner,
    admin,
    member,
    outsider,
    workspaceId,
    otherId,
    ownerId: firstOwner.id,
    adminId,
    memberId,
    foreignId,
  };
}
