import { expect, type Page, test } from "@playwright/test";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

/** Fills the program form's basics; the slug is made unique per run. */
async function fillBasics(page: Page, name: string) {
  await page.getByLabel("Program name").fill(name);
  await page
    .getByLabel("Sign-up page address")
    .fill(`${name.toLowerCase().replaceAll(" ", "-")}-${Date.now()}`);
  await page.getByLabel("Your website").fill("https://acme.example");
}

async function firstProgram(page: Page, company: string) {
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("programs"),
    company,
  });
  await page.goto(`/workspaces/${workspaceId}/program`);
  await fillBasics(page, "Acme Partners");
  await page.getByRole("button", { name: "Create program" }).click();
  await expect(page.getByText("Program created")).toBeVisible();
  // The form becomes the new program's once the list refreshes.
  await expect(
    page.getByRole("button", { name: "Save changes" }),
  ).toBeVisible();
  return workspaceId;
}

test("an owner adds a second program from Program settings and lands on it", async ({
  page,
}) => {
  test.slow();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await firstProgram(page, "Two Programs");

  // Cancelling goes back to the program they were on.
  await page.getByRole("button", { name: "Add program" }).click();
  await expect(
    page.getByRole("heading", { name: "New program" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByLabel("Program name")).toHaveValue("Acme Partners");

  await page.getByRole("button", { name: "Add program" }).click();
  await expect(page.getByLabel("Program name")).toHaveValue("");
  await fillBasics(page, "Acme Resellers");
  await page.getByRole("button", { name: "Create program" }).click();
  // The first program's toast may still be showing.
  await expect(page.getByText("Program created").last()).toBeVisible();
  await expect(page.getByRole("heading", { name: "New program" })).toHaveCount(
    0,
  );

  await expect(page).toHaveURL(/[?&]program=[0-9a-f-]{36}/);
  await expect(page.getByLabel("Program name")).toHaveValue("Acme Resellers");
  const picker = page.getByLabel("Program", { exact: true });
  await expect(picker.locator("option")).toHaveCount(2);
  await expect(picker.locator("option:checked")).toHaveText(
    /^Acme Resellers ·/,
  );

  // The choice survives a reload, and the picker switches back.
  await page.reload();
  await expect(page.getByLabel("Program name")).toHaveValue("Acme Resellers");
  await picker.selectOption({ label: "Acme Partners · 0 affiliates" });
  await expect(page.getByLabel("Program name")).toHaveValue("Acme Partners");
  expect(errors).toEqual([]);
});

test("an owner sets performance tiers and sees them saved", async ({
  page,
}) => {
  test.slow();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await firstProgram(page, "Tiered Rates");
  const customers = (n: number) =>
    page.getByLabel(`Tier ${n}: from paying customers`);
  const rate = (n: number) => page.getByLabel(`Tier ${n}: rate (%)`);

  await page.getByRole("button", { name: "Add tier" }).click();
  await customers(1).fill("5");
  await rate(1).fill("25");
  await page.getByRole("button", { name: "Add tier" }).click();
  await customers(2).fill("5");
  await rate(2).fill("30");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(
    page.getByText("More customers than the tier above."),
  ).toBeVisible();

  await customers(2).fill("20");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Program saved")).toBeVisible();

  await page.reload();
  await expect(customers(1)).toHaveValue("5");
  await expect(rate(1)).toHaveValue("25");
  await expect(customers(2)).toHaveValue("20");
  await expect(rate(2)).toHaveValue("30");

  // Removing a tier saves too.
  await page.getByRole("button", { name: "Remove tier 2" }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Program saved").first()).toBeVisible();
  await page.reload();
  await expect(customers(1)).toHaveValue("5");
  await expect(customers(2)).toHaveCount(0);
  expect(errors).toEqual([]);
});
