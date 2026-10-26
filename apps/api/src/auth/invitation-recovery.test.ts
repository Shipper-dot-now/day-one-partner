import { invitation } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import type { Email } from "@dop/email";
import { jobs } from "@dop/queue";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import {
  createTestApp,
  signUp,
  type TestApp,
  WEB_URL,
} from "../test/harness.ts";
import { createWorkspaceFixture } from "../test/workspace-fixture.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ queueEmails: true });
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

function post(path: string, cookie: string, body: object) {
  return t.app.request(`/api/auth/organization/${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: WEB_URL,
      Cookie: cookie,
    },
    body: JSON.stringify(body),
  });
}

function invite(cookie: string, workspaceId: string, resend = false) {
  return post("invite-member", cookie, {
    email: "invitee@example.test",
    role: "admin",
    organizationId: workspaceId,
    resend,
  });
}

async function pending(workspaceId: string) {
  const rows = await t.deps.db.query.invitation.findMany({
    where: (table) => eq(table.organizationId, workspaceId),
  });
  const row = rows.at(-1);
  if (!row) throw new Error("Missing invitation");
  return row;
}

it.each(["owner", "admin"] as const)(
  "%s can queue a renewed invitation preserving its role",
  async (role) => {
    const f = await createWorkspaceFixture(t);
    expect((await invite(f.owner, f.workspaceId)).status).toBe(200);
    const original = await pending(f.workspaceId);
    await t.deps.db
      .update(invitation)
      .set({ expiresAt: new Date(Date.now() + 1000) })
      .where(eq(invitation.id, original.id));
    const response = await invite(f[role], f.workspaceId, true);
    expect(response.status).toBe(200);
    const renewed = await pending(f.workspaceId);
    expect(renewed.id).toBe(original.id);
    expect(renewed.role).toBe("admin");
    expect(renewed.expiresAt.getTime()).toBeGreaterThan(Date.now() + 1000);
    const queued = await t.deps.boss.findJobs<Email>(jobs.email.name);
    const messages = queued.filter((job) => job.data.to === original.email);
    expect(messages).toHaveLength(2);
    expect(messages.at(-1)?.data.template.actionUrl).toContain(original.id);
  },
);

it("replaces an expired invitation and only the renewed link joins with the original role", async () => {
  const f = await createWorkspaceFixture(t);
  expect((await invite(f.owner, f.workspaceId)).status).toBe(200);
  const original = await pending(f.workspaceId);
  await t.deps.db
    .update(invitation)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(invitation.id, original.id));
  expect((await invite(f.owner, f.workspaceId, true)).status).toBe(200);
  const rows = await t.deps.db.query.invitation.findMany({
    where: (table) => eq(table.organizationId, f.workspaceId),
  });
  const renewed = rows.find((row) => row.id !== original.id);
  expect(renewed?.role).toBe("admin");
  const cookie = await signUp(t.app, original.email);
  expect(
    (await post("accept-invitation", cookie, { invitationId: original.id }))
      .status,
  ).toBe(400);
  expect(
    (await post("accept-invitation", cookie, { invitationId: renewed?.id }))
      .status,
  ).toBe(200);
  const user = await t.deps.db.query.user.findFirst({
    where: (table) => eq(table.email, original.email),
  });
  if (!user) throw new Error("Invitee missing");
  const member = await t.deps.db.query.member.findFirst({
    where: (table) =>
      and(eq(table.organizationId, f.workspaceId), eq(table.userId, user.id)),
  });
  expect(member?.role).toBe("admin");
});

it.each(["member", "outsider"] as const)(
  "%s cannot resend another invitation or queue its email",
  async (role) => {
    const f = await createWorkspaceFixture(t);
    expect((await invite(f.owner, f.workspaceId)).status).toBe(200);
    const original = await pending(f.workspaceId);
    const before = await t.deps.boss.findJobs<Email>(jobs.email.name);
    const response = await invite(f[role], f.workspaceId, true);
    expect(response.status).toBe(role === "member" ? 403 : 400);
    expect(await pending(f.workspaceId)).toEqual(original);
    expect(await t.deps.boss.findJobs<Email>(jobs.email.name)).toHaveLength(
      before.length,
    );
  },
);

it("reports queue failure and allows a later resend to succeed", async () => {
  const f = await createWorkspaceFixture(t);
  expect((await invite(f.owner, f.workspaceId)).status).toBe(200);
  const toInvitee = async () =>
    (await t.deps.boss.findJobs<Email>(jobs.email.name)).filter(
      (job) => job.data.to === "invitee@example.test",
    );
  const before = (await toInvitee()).length;
  const outage = vi
    .spyOn(t.deps.boss, "send")
    .mockRejectedValue(new Error("queue unavailable"));
  try {
    expect((await invite(f.owner, f.workspaceId, true)).status).toBe(503);
  } finally {
    outage.mockRestore();
  }
  // The failed resend queued nothing; the later one queues its email.
  expect(await toInvitee()).toHaveLength(before);
  expect((await invite(f.owner, f.workspaceId, true)).status).toBe(200);
  expect(await toInvitee()).toHaveLength(before + 1);
});
