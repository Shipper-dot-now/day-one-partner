import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";
import { openMigrationExports } from "./migration-helpers.ts";

test("native customer import keeps paying customers visible for review and sets cancelled ones apart", async ({
  page,
}, testInfo) => {
  test.slow();
  const workspaceId = await customerWorkspace(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openMigrationExports(page, workspaceId, true);
  await page.getByLabel("Switching from").selectOption("firstpromoter");
  await page.getByLabel("Cutover date and time").fill("2026-01-01T12:00");
  await nativeFiles(page);
  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(
    page.getByRole("heading", { name: "Review import" }),
  ).toBeVisible();
  await expect(
    page.getByText("1 affiliates, 3 customers, 0 opening balances.", {
      exact: false,
    }),
  ).toBeVisible();
  await page.getByRole("checkbox").check();
  await page
    .getByRole("button", { name: "Import records", exact: true })
    .click();
  const customers = page.getByRole("region", { name: "Imported customers" });
  await expect(
    customers.getByText("3 source records", { exact: false }),
  ).toBeVisible();
  await expect(
    customers.getByText("1 need referrer review", { exact: false }),
  ).toBeVisible();
  await customers
    .getByText("application-42 · active · inactive", { exact: true })
    .click();
  await expect(
    customers.getByLabel("Original referrer in this program"),
  ).toHaveValue(/.+/);
  await expect(customers.getByLabel("Previous commission history")).toHaveValue(
    "unknown",
  );
  await expect(
    customers.getByRole("button", { name: "Activate commission attribution" }),
  ).toBeDisabled();
  await customers
    .getByLabel("Previous commission history")
    .selectOption("known");
  await expect(
    customers.getByLabel("First payment that earned commission", {
      exact: true,
    }),
  ).toHaveAttribute("type", "datetime-local");
  await customers
    .getByLabel("Previous commission history")
    .selectOption("unknown");
  await verifyIssueDownload(
    page,
    testInfo.outputPath("customer-import-issues.csv"),
  );
  await customers.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("customer-review-desktop.png"),
    fullPage: false,
  });
  await verifyBillingReview(page);
  await page.reload();
  await page
    .getByText("Import details, customer review and history", { exact: true })
    .click();
  await expect(
    customers.getByText("3 source records", { exact: false }),
  ).toBeVisible();
  // r3 paid and then cancelled, and isn't in Stripe: set apart, not reviewed.
  await expect(
    customers.getByText("1 cancelled: not in Stripe", { exact: false }),
  ).toBeVisible();
  await expect(
    customers.getByText("gone@example.test", { exact: false }),
  ).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await customers.scrollIntoViewIfNeeded();
  await expectNoOverflow(page);
  await page.screenshot({
    path: testInfo.outputPath("customer-review-mobile.png"),
    fullPage: false,
  });
  expect(errors).toEqual([]);
});

async function customerWorkspace(page: Page) {
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("native-import"),
    company: "Native customer rehearsal",
  });
  const response = await page.request.post(
    `/v1/workspaces/${workspaceId}/programs`,
    {
      data: {
        name: "Original campaign",
        slug: `native-${Date.now()}`,
        websiteUrl: "https://company.example",
        commission: {
          reward: { type: "percentage", basisPoints: 2000 },
          duration: { type: "lifetime" },
        },
      },
    },
  );
  expect(response.ok()).toBe(true);
  return workspaceId;
}
async function nativeFiles(page: Page) {
  await page.getByLabel("Affiliates export", { exact: true }).setInputFiles({
    name: "promoters.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "id,email,name,status,codes,sourceCampaign\np1,partner@example.test,Original Partner,approved,original,Original campaign",
    ),
  });
  await page
    .getByLabel("Referred customers export", { exact: true })
    .setInputFiles({
      name: "referrals.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        "id,state,email,uid,promoter_email,campaign,created_at,customer_since\nr1,active,,application-42,partner@example.test,Original campaign,2025-01-01 00:00:00 UTC,2025-01-15 00:00:00 UTC\nr2,active,buyer@example.test,application-43,absent@example.test,Other,2025-01-02 00:00:00 UTC,2025-02-01 00:00:00 UTC\nr3,cancelled,gone@example.test,application-44,partner@example.test,Original campaign,2025-01-03 00:00:00 UTC,2025-02-01 00:00:00 UTC",
      ),
    });
}

async function verifyBillingReview(page: Page) {
  const customers = page.getByRole("region", { name: "Imported customers" });
  await customers
    .getByLabel("Verified Stripe customer ID")
    .fill("cus_rehearsal");
  await customers
    .getByLabel("Billing match evidence")
    .fill("Application UID crosswalk checked in the company's billing records");
  await customers.getByRole("checkbox").check();
  await customers
    .getByRole("button", { name: "Verify and save review" })
    .click();
  await expect(customers.getByRole("alert")).toContainText(
    "Connect Stripe in the customer's selected mode first.",
  );
}
async function verifyIssueDownload(page: Page, path: string) {
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download customer issues" }).click();
  const download = await pending;
  await download.saveAs(path);
  const csv = await readFile(path, "utf8");
  expect(csv).toContain("source_referral_id");
  expect(csv).toContain("application-42");
  expect(csv).toContain("application-43");
  // Cancelled and not in Stripe: nothing to review, so not listed.
  expect(csv).not.toContain("application-44");
}

async function expectNoOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}
