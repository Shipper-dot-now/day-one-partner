import { expect, test } from "@playwright/test";
import { PASSWORD, signUp, uniqueEmail } from "./helpers.ts";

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
