import { expect, test } from "@playwright/test";
import { seedCreditCustomer } from "./credit-customer-seed.ts";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

test("an owner credits a Stripe customer to an affiliate by hand", async ({
  page,
}) => {
  test.slow();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("credit-owner"),
    company: "Crediting Company",
  });
  await seedCreditCustomer(workspaceId);
  await page.goto(`/workspaces/${workspaceId}/affiliates`);
  const row = page.getByRole("listitem").filter({ hasText: "Credit Partner" });
  await row.getByRole("button", { name: "Credit a customer" }).click();
  const form = page.getByRole("form", { name: "Credit a customer" });
  await expect(
    form.getByText("payments from now on earn commission for Credit Partner"),
  ).toBeVisible();

  await form.getByRole("button", { name: "Credit customer" }).click();
  await expect(
    form.getByText("Enter the customer ID from Stripe, starting with cus_."),
  ).toBeVisible();
  // Someone else's customer stays with them, and the form says whose it is.
  await form.getByLabel("Stripe customer ID").fill("cus_taken");
  await form.getByRole("button", { name: "Credit customer" }).click();
  await expect(
    form.getByText(/already credited to Earlier Partner/),
  ).toBeVisible();
  // A new customer is checked against Stripe, which needs a connection.
  await form.getByLabel("Stripe customer ID").fill("cus_new");
  await form.getByRole("button", { name: "Credit customer" }).click();
  await expect(form.getByText("Connect Stripe first.")).toBeVisible();

  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(form).toHaveCount(0);
  expect(errors).toEqual([]);
});
