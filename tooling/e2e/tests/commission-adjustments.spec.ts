import { expect, test } from "@playwright/test";
import { seedCommissionHistory } from "./commission-history-seed.ts";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

test("an owner adjusts a commission by hand and sees the new amount", async ({
  page,
}) => {
  test.slow();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("adjust-owner"),
    company: "Adjusting Company",
  });
  const response = await page.request.post(
    `/v1/workspaces/${workspaceId}/programs`,
    {
      data: {
        name: "Adjusting Partners",
        slug: `adjust-${Date.now()}`,
        websiteUrl: "https://adjust.example",
        commission: {
          reward: { type: "percentage", basisPoints: 2000 },
          duration: { type: "lifetime" },
        },
      },
    },
  );
  const program: { id: string } = await response.json();
  // Earned $18.00, a partial refund took $4.50: $13.50 is left.
  const id = await seedCommissionHistory(workspaceId, program.id);
  await page.goto(`/workspaces/${workspaceId}/commissions/${id}`);
  await expect(page.getByText("$13.50", { exact: true })).toBeVisible();
  await expect(page.getByText("No adjustments yet.")).toBeVisible();

  await page.getByRole("button", { name: "Adjust amount" }).click();
  const form = page.getByRole("form", { name: "Adjust amount" });
  await form.getByRole("button", { name: "Save adjustment" }).click();
  await expect(
    form.getByText("Enter an amount, like 25 or 9.99."),
  ).toBeVisible();
  await expect(form.getByText("Say why, for your records.")).toBeVisible();
  await form.getByLabel("Change").selectOption("decrease");
  await form.getByLabel("Amount (USD)").fill("20");
  await expect(
    form.getByText("That's more than is left of this commission."),
  ).toBeVisible();

  await form.getByLabel("Change").selectOption("increase");
  await form.getByLabel("Amount (USD)").fill("5");
  await form.getByLabel("Reason").fill("Launch bonus agreed by email");
  await form.getByRole("button", { name: "Save adjustment" }).click();
  await expect(page.getByText("Commission adjusted")).toBeVisible();
  await expect(form).toHaveCount(0);
  await expect(page.getByText("$18.50", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Adjusted by hand", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Launch bonus agreed by email (by Olu Owner)"),
  ).toBeVisible();

  await page.reload();
  await expect(page.getByText("$18.50", { exact: true })).toBeVisible();
  await expect(page.getByText("+$5.00").first()).toBeVisible();
  await page.goto(`/workspaces/${workspaceId}/commissions`);
  await expect(page.getByText("$18.50").first()).toBeVisible();
  expect(errors).toEqual([]);
});
