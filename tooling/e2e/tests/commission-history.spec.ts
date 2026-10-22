import { expect, type Page, test } from "@playwright/test";
import { seedCommissionHistory } from "./commission-history-seed.ts";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

async function historyFixture(page: Page) {
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("history-owner"),
    company: "History Company",
  });
  const response = await page.request.post(
    `/v1/workspaces/${workspaceId}/programs`,
    {
      data: {
        name: "History Partners",
        slug: `history-${Date.now()}`,
        websiteUrl: "https://history.example",
        commission: {
          reward: { type: "percentage", basisPoints: 2000 },
          duration: { type: "lifetime" },
        },
      },
    },
  );
  const program: { id: string } = await response.json();
  const id = await seedCommissionHistory(workspaceId, program.id);
  return { workspaceId, id };
}

test("commission details explain earnings, refunds and review on desktop and mobile", async ({
  page,
}, testInfo) => {
  test.slow();
  const { workspaceId, id } = await historyFixture(page);
  await page.goto(`/workspaces/${workspaceId}/commissions`);
  await page
    .getByRole("link", { name: "View commission details for History Partner" })
    .click();
  await expect(page).toHaveURL(new RegExp(`/commissions/${id}$`));
  await expect(
    page.getByRole("heading", { name: "Commission details" }),
  ).toBeVisible();
  await expect(page.getByText("$99.00", { exact: true })).toBeVisible();
  await expect(page.getByText("$90.00", { exact: true })).toBeVisible();
  await expect(page.getByText("$13.50", { exact: true })).toBeVisible();
  await expect(
    page.getByText("20% of every payment, for as long as the customer pays", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Stripe object: re_history_partial"),
  ).toBeVisible();
  await expect(page.getByText("-$4.50", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Back to commissions" }).click();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(
    page.getByText("Commission approved", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "View commission details for History Partner" })
    .click();
  await expect(
    page.getByText("Review approved", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Reviewed by Olu Owner", { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("commission-desktop.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole("heading", { name: "Commission details" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("commission-mobile.png"),
    fullPage: true,
  });

  const endpoint = `**/v1/workspaces/${workspaceId}/commissions/${id}`;
  await page.route(endpoint, (route) =>
    route.fulfill({ status: 500, json: { error: "Unavailable" } }),
  );
  await page.reload();
  await expect(
    page.getByText("Couldn't load commission details", { exact: true }),
  ).toBeVisible();
  await page.unroute(endpoint);
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(
    page.getByText("Review approved", { exact: true }),
  ).toBeVisible();
  await page.goto(
    `/workspaces/${workspaceId}/commissions/${crypto.randomUUID()}`,
  );
  await expect(
    page.getByText("This commission could not be found in this workspace."),
  ).toBeVisible();
});
