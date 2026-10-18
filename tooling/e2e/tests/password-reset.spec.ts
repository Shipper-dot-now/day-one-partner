import { createDb } from "@dop/db";
import { testDatabaseUrl } from "@dop/db/testing";
import { expect, test } from "@playwright/test";
import { PASSWORD, signUp, uniqueEmail } from "./helpers.ts";

async function resetToken(email: string) {
  const database = createDb(testDatabaseUrl("e2e"), { maxConnections: 1 });
  try {
    const user = await database.db.query.user.findFirst({
      where: (table, { eq }) => eq(table.email, email),
    });
    if (!user) throw new Error("Password reset user missing");
    const record = await database.db.query.verification.findFirst({
      where: (table, { and, eq, like }) =>
        and(
          eq(table.value, user.id),
          like(table.identifier, "reset-password:%"),
        ),
    });
    if (!record) throw new Error("Password reset token missing");
    return record.identifier.slice("reset-password:".length);
  } finally {
    await database.close();
  }
}

test("password recovery changes credentials and makes the link single use", async ({
  page,
}) => {
  const email = uniqueEmail("password-reset");
  await signUp(page, { name: "Ada", email });
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.context().clearCookies();
  await page.goto("/sign-in");
  await page.getByRole("link", { name: "Forgot password?" }).click();
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText("Enter a valid email address.")).toBeVisible();
  await page.getByLabel("Work email").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(
    page.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();

  const token = await resetToken(email);
  const link = `/api/auth/reset-password/${token}?callbackURL=${encodeURIComponent("http://localhost:3200/reset-password")}`;
  await page.goto(link);
  await expect(
    page.getByRole("heading", { name: "Reset your password" }),
  ).toBeVisible();
  await page.getByLabel("New password").fill("short");
  await page.getByLabel("Confirm password").fill("different");
  await page.getByRole("button", { name: "Reset password" }).click();
  await expect(page.getByText("Use at least 10 characters.")).toBeVisible();
  await expect(page.getByText("Passwords don't match.")).toBeVisible();

  const newPassword = "a-new-correct-horse-battery";
  await page.getByLabel("New password").fill(newPassword);
  await page.getByLabel("Confirm password").fill(newPassword);
  await page.getByRole("button", { name: "Reset password" }).click();
  await expect(
    page.getByRole("heading", { name: "Password updated" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Back to sign in" }).click();
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Invalid email or password" }),
  ).toBeVisible();
  await page.getByLabel("Password", { exact: true }).fill(newPassword);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/onboarding$/);

  await page.goto(link);
  await expect(
    page.getByRole("heading", { name: "Request a new reset link" }),
  ).toBeVisible();
});

test("missing and expired reset links explain how to recover", async ({
  page,
}) => {
  for (const path of [
    "/reset-password",
    "/reset-password?error=INVALID_TOKEN",
  ]) {
    await page.goto(path);
    await expect(
      page.getByRole("heading", { name: "Request a new reset link" }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Request a reset link" }).click();
    await expect(page).toHaveURL("/forgot-password");
  }
});

test("unknown emails get the same reset confirmation", async ({ page }) => {
  await page.goto("/forgot-password");
  await page.getByLabel("Work email").fill(uniqueEmail("no-account"));
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(
    page.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();
  await expect(page.getByText(/If an account uses that email/)).toBeVisible();
});
