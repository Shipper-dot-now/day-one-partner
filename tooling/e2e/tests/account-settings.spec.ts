import { createDb } from "@dop/db";
import { testDatabaseUrl } from "@dop/db/testing";
import { expect, test } from "@playwright/test";
import {
  PASSWORD,
  signUp,
  signUpWithWorkspace,
  uniqueEmail,
} from "./helpers.ts";

test("account settings works before workspace creation and validates changes", async ({
  page,
  browser,
}, testInfo) => {
  const email = uniqueEmail("account");
  await signUp(page, { name: "Ada", email });
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.goto("/settings/account");
  await expect(
    page.getByRole("heading", { name: "Account settings" }),
  ).toBeVisible();
  await page.getByLabel("Your name").fill(" ");
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(page.getByText("Enter your name.")).toBeVisible();
  await page.getByLabel("Your name").fill("Ada Lovelace");
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(page.getByText("Name updated.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Your name")).toHaveValue("Ada Lovelace");

  const other = await browser.newContext();
  const otherPage = await other.newPage();
  await otherPage.goto("http://localhost:3200/sign-in");
  await otherPage.getByLabel("Work email").fill(email);
  await otherPage.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await otherPage.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(otherPage).toHaveURL(/\/onboarding$/);

  await page.getByRole("button", { name: "Update password" }).click();
  await expect(page.getByText("Enter your current password.")).toBeVisible();
  await page
    .getByLabel("Current password", { exact: true })
    .fill("wrong-password");
  await page.getByLabel("New password", { exact: true }).fill("short");
  await page.getByLabel("Confirm new password").fill("different");
  await page.getByRole("button", { name: "Update password" }).click();
  await expect(page.getByText("Use at least 10 characters.")).toBeVisible();
  await expect(page.getByText("Passwords don't match.")).toBeVisible();
  const newPassword = "a-new-correct-password";
  await page.getByLabel("New password", { exact: true }).fill(newPassword);
  await page.getByLabel("Confirm new password").fill(newPassword);
  await page.getByRole("button", { name: "Update password" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Invalid password" }),
  ).toBeVisible();
  await page.getByLabel("Current password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Update password" }).click();
  await expect(
    page.getByText(
      "Password updated. Your other sessions have been signed out.",
    ),
  ).toBeVisible();
  await otherPage.goto("http://localhost:3200/settings/account");
  await expect(otherPage).toHaveURL(/\/sign-in\?next=/);
  await other.close();
  await expect(
    page.getByLabel("Current password", { exact: true }),
  ).toHaveValue("");
  await expect(page.getByLabel("New password", { exact: true })).toHaveValue(
    "",
  );
  await page.reload();
  await expect(page.getByLabel("Your name")).toHaveValue("Ada Lovelace");
  await page.screenshot({
    path: testInfo.outputPath("account-settings.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("account-settings-mobile.png"),
    fullPage: true,
  });
});

test("email is disabled and direct email-change requests are rejected", async ({
  page,
}) => {
  const email = uniqueEmail("fixed-email");
  await signUp(page, { name: "Ada", email });
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.goto("/settings/account");
  await expect(
    page.getByLabel("Email address", { exact: true }),
  ).toBeDisabled();
  await expect(page.getByLabel("Email address", { exact: true })).toHaveValue(
    email,
  );
  await expect(page.getByRole("button", { name: "Change email" })).toHaveCount(
    0,
  );
  const emailChange = await page.request.post("/api/auth/change-email", {
    headers: { Origin: new URL(page.url()).origin },
    data: { newEmail: uniqueEmail("new-address") },
  });
  expect(emailChange.status()).toBe(400);
  expect(await emailChange.json()).toMatchObject({
    code: "CHANGE_EMAIL_DISABLED",
  });

  await page.reload();
  await expect(page.getByLabel("Email address", { exact: true })).toHaveValue(
    email,
  );
});

test("user menu opens account settings and signed-out visitors must sign in", async ({
  page,
}) => {
  await page.goto("/settings/account");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fsettings%2Faccount$/);
  const email = uniqueEmail("account-menu");
  await signUpWithWorkspace(page, { email, company: "Settings workspace" });
  await page
    .getByRole("button", { name: new RegExp(`Olu Owner ${email}`) })
    .click();
  await page.getByRole("menuitem", { name: "Account settings" }).click();
  // Opened from a workspace, it stays inside that workspace's sidebar.
  await expect(page).toHaveURL(/\/workspaces\/[^/]+\/account$/);
  await expect(page.getByRole("link", { name: "Payouts" })).toBeVisible();
  await expect(page.getByLabel("Your name")).toHaveValue("Olu Owner");
});

test("Google-only users can request a password instead of changing a missing one", async ({
  page,
}) => {
  const email = uniqueEmail("google-account");
  await signUp(page, { name: "Google User", email });
  await expect(page).toHaveURL(/\/onboarding$/);
  const database = createDb(testDatabaseUrl("e2e"), { maxConnections: 1 });
  try {
    const user = await database.db.query.user.findFirst({
      where: (table, { eq }) => eq(table.email, email),
    });
    if (!user) throw new Error("Google-only test user missing");
    await database.db
      .$client`update account set provider_id = 'google', password = null where user_id = ${user.id}`;
  } finally {
    await database.close();
  }
  await page.goto("/settings/account");
  await expect(
    page.getByLabel("Current password", { exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("link", { name: "request a password reset link" })
    .click();
  await expect(page).toHaveURL("/forgot-password");
});

test("the sign-in email shows as verified and can't be changed", async ({
  page,
}) => {
  await signUp(page, { name: "Ada", email: uniqueEmail("email-settings") });
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.goto("/settings/account");
  await expect(page.getByText("Verified", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Change email" })).toHaveCount(
    0,
  );
  await expect(
    page.getByLabel("Email address", { exact: true }),
  ).toBeDisabled();
});
