import { expect, test } from "@playwright/test";
import { seedSearchAffiliates } from "./affiliate-search-seed.ts";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

test("companies search, filter, page and review affiliates", async ({
  page,
}) => {
  test.slow();
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("search-owner"),
    company: "Search Company",
  });
  const response = await page.request.post(
    `/v1/workspaces/${workspaceId}/programs`,
    {
      data: {
        name: "Search Partners",
        slug: `search-${Date.now()}`,
        websiteUrl: "https://search.example",
        commission: {
          reward: { type: "percentage", basisPoints: 2000 },
          duration: { type: "lifetime" },
        },
      },
    },
  );
  const program: { id: string } = await response.json();
  await seedSearchAffiliates(workspaceId, program.id);
  await page.goto(`/workspaces/${workspaceId}/affiliates`);
  await expect(page.getByText("52 matching", { exact: false })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Load more affiliates" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Load more affiliates" }).click();
  await expect(
    page.getByText("Unique Applicant", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Load more affiliates" }),
  ).toHaveCount(0);
  await page.getByLabel("Search affiliates").fill("UNIQUE");
  await expect(page.getByText("1 matching", { exact: false })).toBeVisible();
  await page.getByLabel("Affiliate status").selectOption("approved");
  await expect(
    page.getByText("No affiliates match these filters."),
  ).toBeVisible();
  await page.getByLabel("Affiliate status").selectOption("pending");
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(
    page.getByText("No affiliates match these filters."),
  ).toBeVisible();
  await page.getByLabel("Affiliate status").selectOption("approved");
  await expect(
    page.getByText("Unique Applicant", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("Search affiliates").fill("nobody-matches");
  await expect(
    page.getByText("No affiliates match these filters."),
  ).toBeVisible();
  await page.getByLabel("Search affiliates").fill("");
  await page.getByLabel("Affiliate status").selectOption("all");
  await expect(page.getByText("52 matching", { exact: false })).toBeVisible();
  await expect(
    page.getByText("Search Partner 1", { exact: true }),
  ).toBeVisible();
});
