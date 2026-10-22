import { expect, test } from "@playwright/test";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

test("billing is free and says so on installs without a plan", async ({
  page,
}) => {
  await signUpWithWorkspace(page, {
    email: uniqueEmail("billing"),
    company: "Acme Analytics",
  });
  await page.getByRole("link", { name: "Billing" }).click();
  await expect(page.getByRole("heading", { name: "Billing" })).toBeVisible();
  await expect(
    page.getByText("Day One Partner is free on this install."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Subscribe" })).toHaveCount(0);
});
