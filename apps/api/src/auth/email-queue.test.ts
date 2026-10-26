import { resetDatabase } from "@dop/db/testing";
import type { Email } from "@dop/email";
import { enqueueEmail, jobs } from "@dop/queue";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import {
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
  WEB_URL,
} from "../test/harness.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ queueEmails: true });
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

function post(path: string, body: object, cookie = "") {
  return t.app.request(`/api/auth/${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: WEB_URL,
      Cookie: cookie,
    },
    body: JSON.stringify(body),
  });
}

it("persists verification, reset and invitation messages before responding", async () => {
  const cookie = await signUp(t.app, "queued@example.test");
  const workspaceId = await createWorkspace(t.app, cookie, "queued-workspace");
  expect(
    (
      await post("request-password-reset", {
        email: "queued@example.test",
        redirectTo: `${WEB_URL}/reset-password`,
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await post(
        "organization/invite-member",
        {
          email: "invited@example.test",
          role: "member",
          organizationId: workspaceId,
        },
        cookie,
      )
    ).status,
  ).toBe(200);

  const queued = await t.deps.boss.findJobs<Email>(jobs.email.name);
  expect(queued).toHaveLength(3);
  expect(queued.map((job) => job.data.template.kind).sort()).toEqual([
    "invitation",
    "password-reset",
    "verification",
  ]);
  for (const job of queued) {
    expect(job.state).toBe("created");
    expect(job.retryLimit).toBe(12);
    expect(Date.parse(job.data.expiresAt)).toBeGreaterThan(Date.now());
    expect(job.data.template.actionUrl).toContain(WEB_URL);
  }
  const reset = queued.find(
    (job) => job.data.template.kind === "password-reset",
  );
  const record = await t.deps.db.query.verification.findFirst({
    where: (table, { like }) => like(table.identifier, "reset-password:%"),
  });
  expect(reset?.data.expiresAt).toBe(record?.expiresAt.toISOString());
});

it("does not queue verification for disabled email changes", async () => {
  const cookie = await signUp(t.app, "current@example.test");
  const response = await post(
    "change-email",
    { newEmail: "changed@example.test" },
    cookie,
  );
  expect(response.status).toBe(400);
  const queued = await t.deps.boss.findJobs<Email>(jobs.email.name);
  expect(queued).toHaveLength(1);
  expect(queued[0]?.data.to).toBe("current@example.test");
});

it("returns failure when durable email enqueue fails", async () => {
  await signUp(t.app, "queue-failure@example.test");
  const outage = vi
    .spyOn(t.deps.boss, "send")
    .mockRejectedValue(new Error("queue unavailable"));
  try {
    const response = await post("request-password-reset", {
      email: "queue-failure@example.test",
      redirectTo: `${WEB_URL}/reset-password`,
    });
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("reset-password:");
  } finally {
    outage.mockRestore();
  }
});

it("rejects a null enqueue result instead of reporting success", async () => {
  const send = vi.spyOn(t.deps.boss, "send").mockResolvedValueOnce(null);
  try {
    await expect(
      enqueueEmail(t.deps.boss, {
        to: "ada@example.test",
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        template: {
          kind: "verification",
          name: "Ada",
          actionUrl: `${WEB_URL}/verify?token=secret`,
        },
      }),
    ).rejects.toThrow("Email enqueue failed");
  } finally {
    send.mockRestore();
  }
});

it("fails sign-up and verification resend if their email cannot be queued", async () => {
  await signUp(t.app, "verify-failure@example.test");
  const outage = vi
    .spyOn(t.deps.boss, "send")
    .mockRejectedValue(new Error("queue unavailable"));
  try {
    const signup = await post("sign-up/email", {
      name: "Ada",
      email: "new-failure@example.test",
      password: "correct horse battery",
    });
    expect(signup.status).toBe(503);
    const resend = await post("send-verification-email", {
      email: "verify-failure@example.test",
      callbackURL: WEB_URL,
    });
    expect(resend.status).toBe(503);
    expect(await resend.text()).not.toContain("token");
  } finally {
    outage.mockRestore();
  }
});

it("fails invitation requests if their email cannot be queued", async () => {
  const cookie = await signUp(t.app, "invite-failure@example.test");
  const workspaceId = await createWorkspace(t.app, cookie, "failure-workspace");
  const outage = vi
    .spyOn(t.deps.boss, "send")
    .mockRejectedValue(new Error("queue unavailable"));
  try {
    const response = await post(
      "organization/invite-member",
      {
        email: "invited@example.test",
        role: "member",
        organizationId: workspaceId,
      },
      cookie,
    );
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("invitations/");
  } finally {
    outage.mockRestore();
  }
});
