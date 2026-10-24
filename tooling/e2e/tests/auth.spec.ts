import { expect, test } from "@playwright/test";
import {
  PASSWORD,
  signUp,
  signUpWithWorkspace,
  uniqueEmail,
} from "./helpers.ts";

test("signed-out visitors are sent to sign-in and brought back", async ({
  page,
}) => {
  await page.goto("/workspaces/ws_123/team");
  await expect(page).toHaveURL(
    `/sign-in?next=${encodeURIComponent("/workspaces/ws_123/team")}`,
  );
});

test("the form explains invalid input before calling the server", async ({
  page,
}) => {
  await page.goto("/sign-up");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("Enter your name.")).toBeVisible();
  await expect(page.getByText("Enter a valid email address.")).toBeVisible();

  await page.getByLabel("Password").fill("short");
  await expect(page.getByText("Use at least 10 characters.")).toBeVisible();
});

test("wrong credentials show the server's error", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByLabel("Work email").fill(uniqueEmail("nobody"));
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Invalid email or password" }),
  ).toBeVisible();
});

test("?next= can't send people to another site", async ({ page }) => {
  await signUp(page, {
    name: "Ada",
    email: uniqueEmail("redirect"),
    next: "https://evil.example/phish",
  });
  await expect(page).toHaveURL(/^http:\/\/localhost:3200\/onboarding$/);
});

test("signing out doesn't send the next person to the last one's page", async ({
  page,
  browser,
}) => {
  // Someone else with an account, but no workspace yet.
  const otherEmail = uniqueEmail("next-person");
  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  await signUp(other, { name: "Next Person", email: otherEmail });
  await expect(other).toHaveURL(/\/onboarding$/);
  await otherContext.close();

  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("leaving"),
    company: "Leaving Co",
  });
  await page.goto(`/workspaces/${workspaceId}/tracking`);
  await page.getByRole("button", { name: /Olu Owner/ }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/^http:\/\/localhost:3200\/sign-in$/);
  // Signing out loads the page afresh; let it finish before typing.
  await page.waitForLoadState("networkidle");

  await page.getByLabel("Work email").fill(otherEmail);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
});
