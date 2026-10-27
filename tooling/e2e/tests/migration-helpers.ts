import type { Page } from "@playwright/test";
export async function openMigrationExports(
  page: Page,
  workspaceId: string,
  review = false,
) {
  await page.goto(`/workspaces/${workspaceId}/migrations`);
  await page
    .getByText("No API access? Upload exports", { exact: true })
    .click();
  if (review)
    await page
      .getByText("Import details, customer review and history", { exact: true })
      .click();
}
