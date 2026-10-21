import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { signUp, signUpWithWorkspace, uniqueEmail } from "./helpers.ts";
import { seedCommissions } from "./seed.ts";

test("the promoter says where to be paid and the company pays them", async ({
  page,
  browser,
}) => {
  test.slow();
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("owner"),
    company: "Acme Analytics",
  });
  const slug = `acme-${Date.now()}`;
  await page.request.post(`/v1/workspaces/${workspaceId}/programs`, {
    data: {
      name: "Acme Partners",
      slug,
      websiteUrl: "https://acme.example",
      approval: "auto",
      commission: {
        reward: { type: "percentage", basisPoints: 2000 },
        duration: { type: "lifetime" },
      },
    },
  });
  const context = await browser.newContext();
  const promoter = await context.newPage();
  await signUp(promoter, {
    name: "Ada Lovelace",
    email: uniqueEmail("ada"),
    next: "/portal",
  });
  await promoter.waitForURL((url) => url.pathname === "/portal");
  await promoter.request.post(`/v1/programs/${slug}/applications`, {
    data: {},
  });
  await seedCommissions(workspaceId, [{ amount: 980n, paidDaysAgo: 40 }]);

  await page.goto(`/workspaces/${workspaceId}/payouts`);
  await expect(page.getByText("Hasn't added payout details yet")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Create payout" }),
  ).toBeDisabled();

  await promoter.goto("/portal");
  await promoter.getByLabel("Pay me with").selectOption("paypal");
  await promoter.getByLabel("Account email").fill("ada@pay.example");
  await promoter.getByLabel("Name on the account").fill("Ada Lovelace");
  await promoter.getByRole("button", { name: "Save details" }).click();
  await expect(promoter.getByText("Payout details saved")).toBeVisible();

  await page.reload();
  await expect(page.getByText("PayPal · ada@pay.example")).toBeVisible();
  await page.getByRole("button", { name: "Create payout" }).click();
  await expect(page.getByText("Payout created")).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "PayPal file" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^paypal-payouts-.*-USD\.csv$/);
  const path = await file.path();
  expect(await readFile(path, "utf8")).toBe(
    "ada@pay.example,9.80,USD,,Affiliate commissions from Acme Analytics,PAYPAL\r\n",
  );

  await page.getByRole("button", { name: "Mark paid" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Mark paid" })
    .click();
  await expect(page.getByText("1 payout marked paid")).toBeVisible();
  await expect(page.getByText("Nobody is owed money right now.")).toBeVisible();

  await page.goto(`/workspaces/${workspaceId}/commissions`);
  await expect(page.getByText("Paid out")).toBeVisible();

  await promoter.reload();
  await expect(promoter.getByText("$9.80 paid")).toBeVisible();
  await expect(promoter.getByText("Payments received")).toBeVisible();
  await context.close();
});
