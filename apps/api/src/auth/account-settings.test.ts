import { authTables } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  createTestApp,
  sessionCookie,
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

const post = (
  path: string,
  body: Record<string, string | boolean>,
  cookie = "",
) =>
  t.app.request(`/api/auth/${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: WEB_URL,
      Cookie: cookie,
    },
    body: JSON.stringify(body),
  });

async function session(cookie: string) {
  const response = await t.app.request("/api/auth/get-session", {
    headers: { Cookie: cookie },
  });
  return response.json();
}

it("requires a session for all account changes", async () => {
  for (const [path, body] of [
    ["update-user", { name: "Ada" }],
    ["change-email", { newEmail: "new@example.test" }],
    [
      "change-password",
      { currentPassword: "old-password", newPassword: "new-password" },
    ],
  ] as const) {
    expect((await post(path, body)).status).toBe(401);
  }
});

it("updates only the signed-in name and validates its length", async () => {
  const cookie = await signUp(t.app, "ada@example.test");
  await signUp(t.app, "other@example.test");
  for (const name of [" ", "x".repeat(101)]) {
    expect((await post("update-user", { name }, cookie)).status).toBe(400);
  }
  expect(
    (await post("update-user", { name: " Ada Lovelace " }, cookie)).status,
  ).toBe(200);
  expect(await session(cookie)).toMatchObject({
    user: { name: "Ada Lovelace" },
  });
  const other = await t.deps.db.query.user.findFirst({
    where: (table) => eq(table.email, "other@example.test"),
  });
  expect(other?.name).toBe("Test User");
  expect(
    (await post("update-user", { email: "bypass@example.test" }, cookie))
      .status,
  ).toBe(400);
});

it.each([false, true])(
  "rejects email changes without sending verification (verified=%s)",
  async (verified) => {
    const cookie = await signUp(t.app, "ada@example.test");
    await t.deps.db
      .update(authTables.user)
      .set({ emailVerified: verified })
      .where(eq(authTables.user.email, "ada@example.test"));
    const before = t.sentEmails.length;
    const response = await post(
      "change-email",
      { newEmail: "new@example.test" },
      cookie,
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: "CHANGE_EMAIL_DISABLED",
    });
    expect(t.sentEmails).toHaveLength(before);
    expect(await session(cookie)).toMatchObject({
      user: { email: "ada@example.test", emailVerified: verified },
    });
    const user = await t.deps.db.query.user.findFirst({
      where: (table) => eq(table.email, "ada@example.test"),
    });
    expect(user?.emailVerified).toBe(verified);
  },
);

it("checks the current password and revokes all other sessions", async () => {
  const email = "ada@example.test";
  const cookie = await signUp(t.app, email);
  const second = sessionCookie(
    await post("sign-in/email", { email, password: "correct horse battery" }),
  );
  const newPassword = "new correct horse battery";
  expect(
    (
      await post(
        "change-password",
        { currentPassword: "wrong password", newPassword },
        cookie,
      )
    ).status,
  ).toBe(400);
  expect(
    (
      await post(
        "change-password",
        { currentPassword: "correct horse battery", newPassword: "short" },
        cookie,
      )
    ).status,
  ).toBe(400);
  expect(await session(second)).not.toBeNull();
  const changed = await post(
    "change-password",
    {
      currentPassword: "correct horse battery",
      newPassword,
      revokeOtherSessions: true,
    },
    cookie,
  );
  expect(changed.status).toBe(200);
  expect(await session(second)).toBeNull();
  expect(await session(sessionCookie(changed))).toMatchObject({
    user: { email },
  });
  expect(
    (await post("sign-in/email", { email, password: "correct horse battery" }))
      .status,
  ).toBe(401);
  expect(
    (await post("sign-in/email", { email, password: newPassword })).status,
  ).toBe(200);
});

it("lets Google-only users add a password through verified recovery", async () => {
  const email = "google@example.test";
  const cookie = await signUp(t.app, email);
  const user = await t.deps.db.query.user.findFirst({
    where: (table) => eq(table.email, email),
  });
  if (!user) throw new Error("Google test user missing");
  await t.deps.db
    .update(authTables.account)
    .set({ providerId: "google", password: null })
    .where(eq(authTables.account.userId, user.id));
  const newPassword = "a new correct horse battery";
  expect(
    (
      await post(
        "change-password",
        { currentPassword: "correct horse battery", newPassword },
        cookie,
      )
    ).status,
  ).toBe(400);
  expect(
    (
      await post("request-password-reset", {
        email,
        redirectTo: `${WEB_URL}/reset-password`,
      })
    ).status,
  ).toBe(200);
  const verification = await t.deps.db.query.verification.findFirst({
    where: (table, { and, like }) =>
      and(eq(table.value, user.id), like(table.identifier, "reset-password:%")),
  });
  if (!verification) throw new Error("Google recovery token missing");
  const token = verification.identifier.slice("reset-password:".length);
  expect((await post("reset-password", { token, newPassword })).status).toBe(
    200,
  );
  expect(
    (await post("sign-in/email", { email, password: newPassword })).status,
  ).toBe(200);
});
