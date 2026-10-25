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

test("only Day One Partner staff can change the billing terms", async ({
  page,
}) => {
  await signUpWithWorkspace(page, {
    email: uniqueEmail("not-staff"),
    company: "Acme Analytics",
  });
  await page.getByRole("button", { name: /Olu Owner/ }).click();
  await expect(
    page.getByRole("menuitem", { name: "Account settings" }),
  ).toBeVisible();
  await expect(
    page.getByRole("menuitem", { name: "Billing terms" }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.goto("/staff/billing");
  await expect(
    page.getByText("This page is for Day One Partner staff."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Save terms" })).toHaveCount(0);
});
