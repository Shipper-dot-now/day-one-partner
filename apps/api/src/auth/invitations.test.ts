import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  addMember,
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
  WEB_URL,
} from "../test/harness.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
beforeEach(async () => {
  t.sentEmails.length = 0;
  await resetDatabase(t.databaseUrl);
});
afterAll(() => t.close());

const post = (path: string, cookie: string, body: unknown) =>
  t.app.request(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: WEB_URL,
      Cookie: cookie,
    },
    body: JSON.stringify(body),
  });

it("invites a teammate by email who can join and see the workspace", async () => {
  const owner = await signUp(t.app, "owner@example.test");
  const workspaceId = await createWorkspace(t.app, owner, "acme");

  const invite = await post("/api/auth/organization/invite-member", owner, {
    email: "teammate@example.test",
    role: "member",
    organizationId: workspaceId,
  });
  expect(invite.status).toBe(200);

  const email = t.sentEmails.find((e) => e.to === "teammate@example.test");
  const invitationId = email?.text.match(/\/invitations\/([\w-]+)/)?.[1];
  expect(email?.subject).toContain("acme");
  expect(invitationId).toBeTruthy();

  const teammate = await signUp(t.app, "teammate@example.test");
  const accept = await post(
    "/api/auth/organization/accept-invitation",
    teammate,
    {
      invitationId,
    },
  );
  expect(accept.status).toBe(200);

  const view = await t.app.request(`/v1/workspaces/${workspaceId}/stripe`, {
    headers: { Cookie: teammate },
  });
  expect(view.status).toBe(200);
});

it("emails a verification code on sign-up, and signs in only with it", async () => {
  const headers = { "Content-Type": "application/json", Origin: WEB_URL };
  const signup = await t.app.request("/api/auth/sign-up/email", {
    method: "POST",
    headers,
    body: JSON.stringify({
      name: "Ada",
      email: "new@example.test",
      password: "correct horse battery",
    }),
  });
  expect(signup.status).toBe(200);
  // No session until the email is confirmed.
  expect(signup.headers.getSetCookie().join()).not.toContain("session_token");

  const email = t.sentEmails.find((e) => e.to === "new@example.test");
  expect(email?.subject).toBe("Your Day One Partner verification code");
  const code = email?.text.match(/\b\d{6}\b/)?.[0];
  expect(code).toBeDefined();
  // Its link opens the page with the code filled in, after the `#`.
  expect(email?.html).toContain(
    `/verify-email?email=new%40example.test#code=${code}`,
  );

  const verify = (otp: string) =>
    t.app.request("/api/auth/email-otp/verify-email", {
      method: "POST",
      headers,
      body: JSON.stringify({ email: "new@example.test", otp }),
    });
  const wrong = code === "000000" ? "111111" : "000000";
  expect((await verify(wrong)).status).toBe(400);
  const right = await verify(code ?? "");
  expect(right.status).toBe(200);
  expect(right.headers.getSetCookie().join()).toContain("session_token");
});

it("sends a new code when an unconfirmed account signs in", async () => {
  const headers = { "Content-Type": "application/json", Origin: WEB_URL };
  const body = {
    name: "Ada",
    email: "later@example.test",
    password: "correct horse battery",
  };
  await t.app.request("/api/auth/sign-up/email", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const signin = await t.app.request("/api/auth/sign-in/email", {
    method: "POST",
    headers,
    body: JSON.stringify({ email: body.email, password: body.password }),
  });
  expect(signin.status).toBe(403);
  expect(t.sentEmails.filter((e) => e.to === body.email)).toHaveLength(2);
});

it("refuses an invitation to anything but one plain role", async () => {
  const owner = await signUp(t.app, "owner@example.test");
  const organizationId = await createWorkspace(t.app, owner, "acme");
  const admin = await addMember(t, {
    workspaceId: organizationId,
    email: "admin@example.test",
    role: "admin",
  });
  const invite = (role: string) =>
    post("/api/auth/organization/invite-member", admin, {
      organizationId,
      email: "new@example.test",
      role,
    });
  for (const role of ["admin, owner", " owner", "owner ", "admin,member"])
    expect([400, 403]).toContain((await invite(role)).status);
  expect(await t.deps.db.query.invitation.findMany()).toEqual([]);
  expect((await invite("admin")).status).toBe(200);
});
