import { createDb, ledgerEntries, stripeConnections } from "@dop/db";
import { testDatabaseUrl } from "@dop/db/testing";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

test("switches with one click and confirms source payouts after import", async ({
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
    ).not.toBeVisible();
    await expect(
      page.getByRole("heading", { name: "We found 1 affiliate, 1 referral" }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("region", { name: /We found/ })
        .getByRole("definition")
        .filter({ hasText: "$123.45" }),
    ).toBeVisible();
    await page.screenshot({
      path: info.outputPath("connector-summary.png"),
      fullPage: true,
    });
    // Still one click: the only choice, emailing affiliates, starts ticked.
    await expect(page.getByRole("checkbox")).toHaveCount(1);
    await expect(
      page.getByRole("checkbox", { name: /Email affiliates when they earn/ }),
    ).toBeChecked();
    await page
      .getByRole("button", { name: "Switch to Day One Partner", exact: true })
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
    await verifyOldScriptStays(page);
    await verifyNothingToUpdate(page);
    const payoutsOff = page
      .getByRole("region", { name: "Import needs attention", exact: true })
      .getByLabel("Done, payouts are off");
    const savedConfirmation = page.waitForResponse(
      (response) =>
        response.url().endsWith("/source-stopped") &&
        response.request().method() === "POST",
    );
    await payoutsOff.check();
    expect((await savedConfirmation).status()).toBe(200);
    await expect(payoutsOff).toBeDisabled();
    await page.reload();
    await expect(payoutsOff).toBeChecked();
    await verifyRecovery(page);
    // The imported balance is listed apart from commissions earned here.
    await page.goto(`/workspaces/${workspaceId}/commissions`);
    const opening = page.getByText(
      "Imported opening balances: 1 affiliate, $123.45 owed",
    );
    await expect(opening).toBeVisible();
    await opening.click();
    await page.screenshot({
      path: info.outputPath("opening-balances.png"),
      fullPage: true,
    });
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
      name: /Moving from .* to Day One Partner/,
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
    page.getByRole("heading", { name: "We found 1 affiliate, 1 referral" }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(sourceKey).not.toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Switch to Day One Partner",
      exact: true,
    }),
  ).toBeEnabled();
}

async function verifyRecovery(page: Page) {
  // Source payouts are off: the old records can't change a balance anymore.
  await expect(
    page.getByRole("button", { name: "Update balances", exact: true }),
  ).toHaveCount(0);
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

/** Imported under today's rules: updating the balances changes nothing. */
async function verifyNothingToUpdate(page: Page) {
  const imported = page.getByRole("region", {
    name: "Import needs attention",
    exact: true,
  });
  await imported
    .getByRole("button", { name: "Update balances", exact: true })
    .click();
  await expect(
    imported.getByText("Every balance already matches the current rules."),
  ).toBeVisible();
  await imported.getByRole("button", { name: "Close", exact: true }).click();
}

/** No referred customer credited here yet: the old platform's script stays. */
async function verifyOldScriptStays(page: Page) {
  await expect(
    page.getByRole("heading", { name: "Swap the tracking script" }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Keep Rewardful's script running until a referred customer is credited here",
      { exact: false },
    ),
  ).toBeVisible();
}
