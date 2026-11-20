import { expect, type Page, test } from "@playwright/test";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";
import { openMigrationExports } from "./migration-helpers.ts";

test("imports competitor exports through preview and preserves balances on retry", async ({
  page,
}, testInfo) => {
  test.slow();
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("migration-owner"),
    company: "Migration Co",
  });
  await createMigrationProgram(page, workspaceId, "Imported Partners");
  await openMigrationExports(page, workspaceId);
  await page.getByLabel("Import account label").fill("old-account");
  await page.getByLabel("Cutover date and time").fill("2026-01-01T12:00");
  await page.reload();
  await page
    .getByText("No API access? Upload exports", { exact: true })
    .click();
  await expect(page.getByLabel("Import account label")).toHaveValue(
    "old-account",
  );
  await expect(page.getByLabel("Cutover date and time")).toHaveValue(
    "2026-01-01T12:00",
  );
  await expect(page.getByLabel("Cutover date and time")).toHaveAttribute(
    "type",
    "datetime-local",
  );
  const affiliateEmail = uniqueEmail("imported-affiliate");
  await dragExport(page, {
    kind: "promoters",
    content: `id,email,name,status,codes,links\na1,${affiliateEmail},Ada Imported,approved,ada-imported,https://acme.example/?via=ada-imported`,
  });
  await expect(
    page.getByRole("status").filter({ hasText: "promoters.csv" }),
  ).toContainText("1 record");
  await page
    .getByLabel("Referred customers export", { exact: true })
    .setInputFiles({
      name: "customers.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        "id,promoter_id,stripe_customer_id,referred_at,first_paid_at,commissioned_payments\nr1,a1,cus_imported,2025-01-01T00:00:00Z,2025-02-01T00:00:00Z,2",
      ),
    });
  await page
    .getByLabel("Final unpaid balances export", { exact: true })
    .setInputFiles({
      name: "balances.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        "id,promoter_id,amount_minor,currency\nb1,a1,12345,USD",
      ),
    });
  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(
    page.getByRole("heading", { name: "Review import" }),
  ).toBeVisible();
  await expect(page.getByText("USD: 12345 minor units to add.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Import records", exact: true }),
  ).toBeDisabled();
  await page.screenshot({
    path: testInfo.outputPath("migration-preview.png"),
    fullPage: true,
  });
  await page.getByRole("checkbox").check();
  await page
    .getByRole("button", { name: "Import records", exact: true })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "Import complete" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(
    page.getByText(
      "0 affiliates, 0 customers, 0 opening balances. 3 records already imported.",
    ),
  ).toBeVisible();
  await correctOpeningBalance(page);
  await page.screenshot({
    path: testInfo.outputPath("migration-history.png"),
    fullPage: true,
  });
  await verifyCorrectedBalance(page, workspaceId);
});

test("all three company AI services return reviewable suggestions and clear the key", async ({
  page,
}, testInfo) => {
  test.slow();
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("mapping-owner"),
    company: "Mapping Co",
  });
  await createMigrationProgram(page, workspaceId, "Mapping Partners");
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await openMigrationExports(page, workspaceId);
  await expect(page).toHaveURL(`/workspaces/${workspaceId}/migrations`);
  await expect(page).toHaveTitle(/Day One Partner/);
  await page.getByText("Need help matching columns?", { exact: true }).click();
  await page.getByLabel("AI provider API key").fill("wrong-provider-key");
  await page.getByLabel("Model ID", { exact: true }).fill("claude-test");
  await page.getByLabel("AI provider", { exact: true }).selectOption("openai");
  await expect(page.getByLabel("AI provider API key")).toHaveValue("");
  await expect(page.getByLabel("Model ID", { exact: true })).toHaveValue("");
  for (const provider of ["anthropic", "openai", "openrouter"]) {
    const model =
      provider === "openrouter" ? "company/test-model" : "test-model";
    await page.route("**/migrations/mapping", async (route) => {
      expect(route.request().postDataJSON()).toMatchObject({
        provider,
        model,
        headers: ["partner_id", "email"],
      });
      await route.fulfill({
        json: { mapping: { id: "partner_id", email: "email" } },
      });
    });
    await page
      .getByLabel("AI provider", { exact: true })
      .selectOption(provider);
    await page.getByLabel("AI provider API key").fill("browser-test-key");
    await page.getByLabel("Model ID", { exact: true }).fill(model);
    await page
      .getByLabel("Column names separated by |")
      .fill("partner_id|email");
    await page.getByLabel("Model ID", { exact: true }).press("Enter");
    await expect(page.locator("pre").first()).toContainText(
      '"id": "partner_id"',
    );
    await expect(page.getByLabel("AI provider API key")).toHaveValue("");
    await expect(page.getByLabel("AI provider API key")).toHaveAttribute(
      "aria-invalid",
      "false",
    );
    await page.getByRole("button", { name: "Apply mapping" }).click();
    await page.getByText("Column mapping (advanced)", { exact: true }).click();
    await expect(
      page.getByLabel("Column mapping (JSON, optional)"),
    ).toHaveValue(/"id": "partner_id"/);
    await page.getByText("Column mapping (advanced)", { exact: true }).click();
    await page.getByLabel("Model ID", { exact: true }).fill(`${model}-changed`);
    await expect(
      page.getByRole("button", { name: "Apply mapping" }),
    ).toHaveCount(0);
    await page.unroute("**/migrations/mapping");
  }
  await page.screenshot({
    path: testInfo.outputPath("ai-mapping.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByLabel("AI provider", { exact: true })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("ai-mapping-mobile.png"),
    fullPage: true,
  });
  expect(errors).toEqual([]);
});

async function dragExport(
  page: Page,
  input: { kind: string; content: string },
) {
  const transfer = await page.evaluateHandle(({ kind, content }) => {
    const data = new DataTransfer();
    data.items.add(new File([content], `${kind}.csv`, { type: "text/csv" }));
    return data;
  }, input);
  await page
    .getByTestId(`drop-${input.kind}`)
    .dispatchEvent("drop", { dataTransfer: transfer });
  await transfer.dispose();
}

async function verifyCorrectedBalance(page: Page, workspaceId: string) {
  const response = await page.request.get(
    `/v1/workspaces/${workspaceId}/commissions/totals`,
  );
  expect(response.ok()).toBe(true);
  expect(await response.json()).toMatchObject({
    totals: [{ currency: "USD", due: "0" }],
  });
}

async function createMigrationProgram(
  page: Page,
  workspaceId: string,
  name: string,
) {
  const response = await page.request.post(
    `/v1/workspaces/${workspaceId}/programs`,
    {
      data: {
        name,
        slug: `${name.toLowerCase().replaceAll(" ", "-")}-${Date.now()}`,
        websiteUrl: "https://acme.example",
        commission: {
          reward: { type: "percentage", basisPoints: 2000 },
          duration: { type: "lifetime" },
        },
      },
    },
  );
  expect(response.ok()).toBe(true);
}

async function correctOpeningBalance(page: Page) {
  await page
    .getByText("Import details, customer review and history", { exact: true })
    .click();
  await page.getByText("Opening balance corrections", { exact: true }).click();
  await page
    .getByLabel("Correction reason")
    .fill("Balance already paid in old platform");
  await page
    .getByRole("button", { name: "Reverse this opening balance" })
    .click();
  await expect(page.getByText("Reversed", { exact: true })).toBeVisible();
  await page.getByText("Legacy link destinations", { exact: true }).click();
}
