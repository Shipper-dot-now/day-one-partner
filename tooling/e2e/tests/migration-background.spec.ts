import { expect, type Page, test } from "@playwright/test";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";
import { openMigrationExports } from "./migration-helpers.ts";

test("dismisses invalid imports across reloads and restores them for review", async ({
  page,
}, testInfo) => {
  test.slow();
  const workspaceId = await migrationWorkspace(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.getByLabel("Cutover date and time").fill("2026-01-01T12:00");
  await page.getByLabel("Affiliates export", { exact: true }).setInputFiles({
    name: "promoters.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "id,email,name,status,codes\np1,partner@example.test,Partner,approved,",
    ),
  });
  await expect(
    page.getByRole("status").filter({ hasText: "promoters.csv" }),
  ).toContainText("1 record");
  const queued = page.waitForResponse(
    (queuedResponse) =>
      queuedResponse.url().endsWith("/migrations/imports") &&
      queuedResponse.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Preview import" }).click();
  const { id } = await (await queued).json();
  const card = page.getByTestId(`import-${id}`);
  await expect(card.getByRole("alert")).toContainText(
    "codes (1 to 20 referral codes",
  );
  await expect(
    card.getByRole("button", { name: "Retry remaining records" }),
  ).toHaveCount(0);
  await expect(
    card.getByText("Preview has not saved users", { exact: false }),
  ).toBeVisible();
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("failed-import-desktop.png"),
    fullPage: false,
  });
  await card
    .getByRole("button", { name: "Dismiss import", exact: true })
    .click();
  await expect(card).toHaveCount(0);
  await page.reload();
  await page
    .getByText("No API access? Upload exports", { exact: true })
    .click();
  await expect(card).toHaveCount(0);
  await page.getByRole("button", { name: "Show dismissed imports" }).click();
  await expect(
    card.getByRole("button", { name: "Restore import" }),
  ).toBeVisible();
  await card.getByRole("button", { name: "Restore import" }).click();
  await page.getByRole("button", { name: "Hide dismissed imports" }).click();
  await expect(card).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await card.scrollIntoViewIfNeeded();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("failed-import-mobile.png"),
    fullPage: false,
  });
  const response = await page.request.get(
    `/v1/workspaces/${workspaceId}/migrations/imports`,
  );
  expect(response.ok()).toBe(true);
  expect(errors).toEqual([]);
});

async function migrationWorkspace(page: Page) {
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("background-owner"),
    company: "Import rehearsal",
  });
  const program = await page.request.post(
    `/v1/workspaces/${workspaceId}/programs`,
    {
      data: {
        name: "Rehearsal partners",
        slug: `rehearsal-${Date.now()}`,
        websiteUrl: "https://company.example",
        commission: {
          reward: { type: "percentage", basisPoints: 2000 },
          duration: { type: "lifetime" },
        },
      },
    },
  );
  expect(program.ok()).toBe(true);
  await openMigrationExports(page, workspaceId);
  await expect(page).toHaveTitle(/Day One Partner/);
  return workspaceId;
}
