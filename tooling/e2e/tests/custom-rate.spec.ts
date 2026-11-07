import { expect, test } from "@playwright/test";
import { seedAffiliate } from "./custom-rate-seed.ts";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

test("an owner gives one affiliate a custom rate, then puts them back on the program's", async ({
  page,
}) => {
  test.slow();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const email = uniqueEmail("rate-owner");
  const workspaceId = await signUpWithWorkspace(page, {
    email,
    company: "Custom Rates",
  });
  await seedAffiliate(workspaceId, email);
  await page.goto(`/workspaces/${workspaceId}/affiliates`);
  const shown = page.getByText(
    "Custom rate: 30% of every payment, for as long as the customer pays",
  );

  await page.getByRole("button", { name: "Custom rate", exact: true }).click();
  const form = page.getByRole("form", { name: "Custom rate" });
  await form.getByLabel("Percentage").fill("300");
  await form.getByRole("button", { name: "Save custom rate" }).click();
  await expect(form.getByText("Between 0.01 and 100.")).toBeVisible();
  await form.getByLabel("Percentage").fill("30");
  await form.getByLabel("Paid").selectOption("lifetime");
  await form.getByRole("button", { name: "Save custom rate" }).click();
  await expect(page.getByText("Custom rate saved")).toBeVisible();
  await expect(shown).toBeVisible();
  await expect(form).toHaveCount(0);

  await page.reload();
  await expect(shown).toBeVisible();
  await page.getByRole("button", { name: "Use program rate" }).click();
  await expect(page.getByText("Back on the program's rate")).toBeVisible();
  await expect(shown).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Custom rate", exact: true }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});
