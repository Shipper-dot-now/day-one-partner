import { expect, test } from "@playwright/test";
import { signUp, signUpWithWorkspace, uniqueEmail } from "./helpers.ts";
import { seedCommissions } from "./seed.ts";

test("the company reviews held commissions and the affiliate sees their earnings", async ({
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
  const affiliate = await context.newPage();
  await signUp(affiliate, {
    name: "Ada Lovelace",
    email: uniqueEmail("ada"),
    next: "/portal",
  });
  await affiliate.waitForURL((url) => url.pathname === "/portal");
  await affiliate.request.post(`/v1/programs/${slug}/applications`, {
    data: {},
  });

  await seedCommissions(workspaceId, [
    { amount: 980n, paidDaysAgo: 40 },
    { amount: 1_980n, paidDaysAgo: 2, held: true },
  ]);

  await page.goto(`/workspaces/${workspaceId}/commissions`);
  await expect(
    page.getByText("The customer's email is the affiliate's own."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText("Commission approved")).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);

  await affiliate.goto("/portal");
  await expect(affiliate.getByText("$9.80 due · $19.80 pending")).toBeVisible();
  await context.close();
});
