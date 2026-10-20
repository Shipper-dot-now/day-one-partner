import { authTables } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  createTestApp,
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

const post = (path: string, body: Record<string, string>) =>
  t.app.request(`/api/auth/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: WEB_URL },
    body: JSON.stringify(body),
  });

async function requestReset(email: string) {
  const response = await post("request-password-reset", {
    email,
    redirectTo: `${WEB_URL}/reset-password`,
  });
  expect(response.status).toBe(200);
  const message = t.sentEmails.find((item) =>
    item.subject.startsWith("Reset your"),
  );
  const link = message?.text.match(/https?:\/\/\S+/)?.[0];
  if (!link) throw new Error("Password reset email missing its link");
  const url = new URL(link);
  const token = url.pathname.split("/").at(-1);
  if (!token) throw new Error("Password reset link missing its token");
  return { url, token, message };
}

it("sends a reset link and gives unknown emails the same response", async () => {
  await signUp(t.app, "reset@example.test");
  const { url, message } = await requestReset("reset@example.test");
  expect(message?.to).toBe("reset@example.test");
  expect(url.origin).toBe(WEB_URL);
  expect(url.searchParams.get("callbackURL")).toBe(`${WEB_URL}/reset-password`);

  const callback = await t.app.request(`${url.pathname}${url.search}`);
  expect(callback.status).toBe(302);
  expect(callback.headers.get("location")).toMatch(
    /^http:\/\/localhost:3000\/reset-password\?token=/,
  );

  const emailsBefore = t.sentEmails.length;
  const missing = await post("request-password-reset", {
    email: "missing@example.test",
    redirectTo: `${WEB_URL}/reset-password`,
  });
  expect(await missing.json()).toEqual({
    status: true,
    message:
      "If this email exists in our system, check your email for the reset link",
  });
  expect(t.sentEmails).toHaveLength(emailsBefore);
});

it("changes the password once and revokes existing sessions", async () => {
  const email = "reset@example.test";
  const cookie = await signUp(t.app, email);
  const { token } = await requestReset(email);
  const newPassword = "a new correct horse battery";

  expect((await post("reset-password", { token, newPassword })).status).toBe(
    200,
  );
  expect((await post("reset-password", { token, newPassword })).status).toBe(
    400,
  );
  const session = await t.app.request("/api/auth/get-session", {
    headers: { Cookie: cookie },
  });
  expect(await session.json()).toBeNull();
  const oldSignIn = await post("sign-in/email", {
    email,
    password: "correct horse battery",
  });
  expect(oldSignIn.status).toBe(401);
  const newSignIn = await post("sign-in/email", {
    email,
    password: newPassword,
  });
  expect(newSignIn.status).toBe(200);
});

it("rejects expired and forged links without changing the password", async () => {
  const email = "reset@example.test";
  await signUp(t.app, email);
  const { url, token } = await requestReset(email);
  await t.deps.db
    .update(authTables.verification)
    .set({ expiresAt: new Date(0) })
    .where(eq(authTables.verification.identifier, `reset-password:${token}`));

  const callback = await t.app.request(`${url.pathname}${url.search}`);
  expect(callback.headers.get("location")).toBe(
    `${WEB_URL}/reset-password?error=INVALID_TOKEN`,
  );
  for (const invalidToken of [token, "forged"]) {
    const response = await post("reset-password", {
      token: invalidToken,
      newPassword: "another correct horse battery",
    });
    expect(response.status).toBe(400);
  }
  const original = await post("sign-in/email", {
    email,
    password: "correct horse battery",
  });
  expect(original.status).toBe(200);
});

it("rejects reset redirects to another site", async () => {
  await signUp(t.app, "reset@example.test");
  const response = await post("request-password-reset", {
    email: "reset@example.test",
    redirectTo: "https://evil.example/reset-password",
  });
  expect(response.status).toBe(403);
  expect(
    t.sentEmails.some((email) => email.subject.startsWith("Reset your")),
  ).toBe(false);
});
