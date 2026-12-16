import type { Schemas } from "@dop/api-client";
import { expect, test } from "@playwright/test";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

test("keeps the simple switch available while preserving unsupported records for review", async ({
  page,
}, info) => {
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("switch-evidence"),
    company: "Switch evidence rehearsal",
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const connector = reviewFixture();
  await page.route("**/migrations/connectors?*", (route) =>
    route.fulfill({ json: { connectors: [connector], hasDismissed: false } }),
  );
  await page.goto(`/workspaces/${workspaceId}/migrations`);
  await expect(page.getByText("Not verified", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Ready to switch", { exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: /We found/ })
      .getByLabel("Source click attribution"),
  ).not.toBeVisible();
  // Still one click: the only choice, emailing affiliates, starts ticked.
  await expect(page.getByRole("checkbox")).toHaveCount(1);
  await expect(
    page.getByRole("checkbox", { name: /Email affiliates when they earn/ }),
  ).toBeChecked();
  await expect(
    page.getByRole("button", {
      name: "Switch to Day One Partner",
      exact: true,
    }),
  ).toBeEnabled();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: info.outputPath("connector-unverified-mobile.png"),
    fullPage: true,
  });
  connector.status = "attention";
  connector.counts.importedCustomers = 4;
  connector.counts.importedPromoters = 2;
  connector.counts.activeCustomers = 1;
  connector.counts.queuedCustomers = 1;
  connector.counts.pendingReviewCustomers = 2;
  connector.totals = [
    { currency: "USD", amount: "12345", held: "1000" },
    { currency: "EUR", amount: "6789", held: "0" },
  ];
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Import needs attention", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("4 customers imported: 1 active, 1 queued, 2 need review.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "$123.45 known unpaid commissions, plus $10.00 held for review.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    page.getByText("€67.89 known unpaid commissions.", { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: info.outputPath("connector-attention-mobile.png"),
    fullPage: true,
  });
  expect(errors).toEqual([]);
});

function reviewFixture(): Schemas["MigrationConnectorStatus"] {
  return {
    id: "40000000-0000-4000-8000-000000000001",
    source: "firstpromoter",
    status: "ready",
    phase: "prepare",
    sourceAccount: "fixture-source-account",
    fingerprint: "fixture-fingerprint",
    counts: {
      programs: 1,
      promoters: 2,
      archivedPromoters: 0,
      customers: 4,
      commissions: 2,
      imported: 0,
      importedPromoters: 0,
      importedCustomers: 0,
      activeCustomers: 0,
      queuedCustomers: 0,
      pendingReviewCustomers: 0,
      awaitingPaymentCustomers: 0,
      cancelledCustomers: 0,
      unverifiedCommissions: 2,
    },
    totals: [],
    issueCount: 3,
    issues: [],
    programs: [
      {
        id: "campaign-1",
        name: "Unsupported reward fixture",
        destinationProgramId: null,
        rule: null,
        issues: ["Conditional rewards require source evidence."],
        blockingReasons: ["Conditional rewards require source evidence."],
      },
    ],
    cutoverAt: null,
    sourceStoppedAt: null,
    affiliatesToldAt: null,
    affiliatesToTell: 0,
    recentAffiliates: [],
    progress: null,
    error: null,
    createdAt: "2026-10-24T00:00:00.000Z",
    dismissedAt: null,
  };
}
