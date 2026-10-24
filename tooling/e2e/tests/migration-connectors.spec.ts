import { createDb, ledgerEntries, stripeConnections } from "@dop/db";
import { testDatabaseUrl } from "@dop/db/testing";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

test("connects a source, reviews copied terms and switches through the real API and worker", async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("connector"),
    company: "Connector rehearsal",
  });
  const database = createDb(testDatabaseUrl("e2e"));
  try {
    await database.db.insert(stripeConnections).values({
      workspaceId,
      stripeAccountId: `acct_${workspaceId}`,
      livemode: false,
      method: "restricted_key",
      apiKeyCiphertext: "unused-test-credential",
    });
    await page.goto(`/workspaces/${workspaceId}/migrations`);
    await inspectConnectorForm(page, info);
    await pasteSourceKey(page);
    await expect(
      page
        .getByRole("region", { name: /We found/ })
        .getByLabel("Source click attribution"),
    ).toBeVisible();
    await page
      .getByRole("region", { name: /We found/ })
      .getByLabel("Source click attribution")
      .selectOption("first_click");
    await page
      .getByRole("button", { name: "Confirm setting", exact: true })
      .click();
    await expect(
      page
        .getByRole("region", { name: /We found/ })
        .getByLabel("Source click attribution"),
    ).not.toBeVisible();
    await expect(
      page.getByRole("heading", { name: "We found 1 affiliate, 1 customer" }),
    ).toBeVisible();
    await expect(
      page.getByText("$123.45 known unpaid commissions.", { exact: true }),
    ).toBeVisible();
    await page.screenshot({
      path: info.outputPath("connector-summary.png"),
      fullPage: true,
    });
    await page.getByRole("checkbox").check();
    await page
      .getByRole("button", { name: "Switch to Day 1", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Import needs attention",
        exact: true,
      }),
    ).toBeVisible({ timeout: 60_000 });
    const entries = await database.db
      .select()
      .from(ledgerEntries)
      .where(eq(ledgerEntries.workspaceId, workspaceId));
    expect(entries.map((entry) => entry.amount)).toEqual([12345n]);
    await page.screenshot({
      path: info.outputPath("connector-result.png"),
      fullPage: true,
    });
    await expect(
      page
        .getByRole("region", { name: "Import needs attention", exact: true })
        .getByText("Tracking has not been verified.", { exact: false }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Open Tracking", exact: true }),
    ).toHaveAttribute("href", `/workspaces/${workspaceId}/tracking`);
    await verifyRecovery(page);
  } finally {
    await database.close();
  }
});

test("shows the Stripe prerequisite before requesting source credentials", async ({
  page,
}, info) => {
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("connector-prerequisite"),
    company: "Migration prerequisite rehearsal",
  });
  await page.goto(`/workspaces/${workspaceId}/migrations?from=tolt`);
  await expect(page.getByLabel("Your current platform")).toHaveValue("tolt");
  const connectStripe = page.getByRole("link", {
    name: "Connect Stripe",
    exact: true,
  });
  await expect(connectStripe).toHaveAttribute(
    "href",
    `/workspaces/${workspaceId}/settings/stripe`,
  );
  await expect(
    page.getByLabel("Your Rewardful API secret", { exact: true }),
  ).not.toBeVisible();
  await expect(
    page.getByRole("button", { name: "Connect and review" }),
  ).not.toBeVisible();
  await expect(
    page.getByRole("button", { name: "Copy message for my agent" }),
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("connector-prerequisite.png"),
    fullPage: true,
  });
});

async function inspectConnectorForm(page: Page, info: TestInfo) {
  await expect(
    page.getByRole("heading", {
      name: /Moving from .* to Day 1 Partner/,
    }),
  ).toBeVisible();
  await expect(page.getByLabel("Import account label")).not.toBeVisible();
  await page.getByLabel("Your current platform").selectOption("firstpromoter");
  await expect(page.getByLabel("Account ID (next to the key)")).toBeVisible();
  await page
    .getByLabel("Your FirstPromoter API key", { exact: true })
    .fill("temporary-test-key");
  await page.getByLabel("Your current platform").selectOption("rewardful");
  await expect(
    page.getByLabel("Your Rewardful API secret", { exact: true }),
  ).toHaveValue("");
  await page.screenshot({
    path: info.outputPath("connector-desktop.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByLabel("Your Rewardful API secret", { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: info.outputPath("connector-mobile.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 1440, height: 1100 });
}

async function verifyCreatedProgramAvailable(page: Page) {
  const exports = page.getByText("No API access? Upload exports", {
    exact: true,
  });
  await exports.click();
  await expect(page.getByLabel("Import account label")).toBeVisible();
  await exports.click();
}

async function pasteSourceKey(page: Page) {
  const sourceKey = page.getByLabel("Your Rewardful API secret", {
    exact: true,
  });
  // Only fixture credentials enter the clipboard; paste must start discovery.
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() =>
    navigator.clipboard.writeText("fixture-source-key"),
  );
  await sourceKey.focus();
  await page.keyboard.press("ControlOrMeta+V");
  await expect(
    page.getByRole("heading", { name: "We found 1 affiliate, 1 customer" }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(sourceKey).not.toBeVisible();
  await expect(
    page.getByRole("button", { name: "Switch to Day 1", exact: true }),
  ).toBeDisabled();
}

async function verifyRecovery(page: Page) {
  await verifyCreatedProgramAvailable(page);
  await page
    .getByText("Import details, customer review and history", { exact: true })
    .click();
  await page
    .getByRole("button", { name: "Dismiss import", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Import needs attention", exact: true }),
  ).not.toBeVisible();
  await page.getByRole("button", { name: "Show dismissed imports" }).click();
  await expect(
    page.getByRole("button", { name: "Restore import" }),
  ).toBeVisible();
}
