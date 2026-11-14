import { expect, test } from "@playwright/test";
import { signUp, signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

test("a new owner creates a workspace and sees what to set up", async ({
  page,
}) => {
  await signUpWithWorkspace(page, {
    email: uniqueEmail("owner"),
    company: "Acme Analytics",
  });

  await expect(
    page.getByRole("heading", { name: "Get your program ready" }),
  ).toBeVisible();
  await expect(page.getByText("Acme Analytics").first()).toBeVisible();
  await expect(page.getByText("0/5 done")).toBeVisible();
});

test("a website creates the program, and any step can be skipped", async ({
  page,
}) => {
  await signUp(page, { name: "Olu Owner", email: uniqueEmail("owner") });
  await expect(page).toHaveURL(/\/onboarding$/);
  await expect(page.getByText(/Free until .* \$10,000 a month/)).toBeVisible();
  await page.getByLabel("Company name").fill("Acme Analytics");
  await page.getByLabel("Website (optional)").fill("acme.example");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page).toHaveURL(/\/workspaces\/[^/]+$/);
  await expect(page.getByText("1/5 done")).toBeVisible();

  // Skipping is remembered, and undoing it brings the step back.
  await page.getByRole("button", { name: "Skip Connect payments" }).click();
  await expect(page.getByText("Skipped", { exact: true })).toBeVisible();
  await page.reload();
  const undo = page.getByRole("button", {
    name: "Undo skipping Connect payments",
  });
  await expect(undo).toBeVisible();
  await undo.click();
  await expect(page.getByText("Skipped", { exact: true })).toHaveCount(0);

  // The test sale points at the program's own sign-up page.
  await page.getByRole("link", { name: /Make a test sale/ }).click();
  await expect(page).toHaveURL(/\/tracking#test-sale$/);
  await expect(page.getByText(/\/join\/acme-analytics/)).toBeVisible();
});

test("tracking can be handed to an AI tool or a developer", async ({
  page,
  context,
}) => {
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("owner"),
    company: "Acme Analytics",
  });
  await page.goto(`/workspaces/${workspaceId}/tracking`);

  await expect(
    page.getByRole("link", { name: "Claude", exact: true }),
  ).toHaveAttribute(
    "href",
    new RegExp(`^https://claude\\.ai/new\\?q=.*${workspaceId}`),
  );
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Send to my developer" }).click();
  await expect(
    page.getByText("Copied. Paste it to your developer."),
  ).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain(`data-key="${workspaceId}"`);

  await page.getByRole("tab", { name: "Discount codes" }).click();
  await expect(
    page.getByRole("button", { name: "Assign codes on Affiliates" }),
  ).toBeVisible();
});

test("someone switching tools goes straight to the import", async ({
  page,
}) => {
  await signUp(page, { name: "Olu Owner", email: uniqueEmail("owner") });
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByLabel("Company name").fill("Switching Co");
  await page
    .getByLabel("Using another affiliate tool?")
    .selectOption("rewardful");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page).toHaveURL(/\/migrations\?source=rewardful$/);
  // The connected switch imports the program too, so it opens on the
  // chosen tool without asking for a program first.
  await expect(page.getByLabel("Your current platform")).toHaveValue(
    "rewardful",
  );
  await expect(
    page.getByRole("heading", { name: "Paste your Rewardful API secret" }),
  ).toBeVisible();
});
