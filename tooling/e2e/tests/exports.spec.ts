import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { seedAffiliate } from "./custom-rate-seed.ts";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

test("an owner downloads the affiliates as a CSV file", async ({ page }) => {
  test.slow();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const email = uniqueEmail("export-owner");
  const workspaceId = await signUpWithWorkspace(page, {
    email,
    company: "Export Co",
  });
  await seedAffiliate(workspaceId, email);
  await page.goto(`/workspaces/${workspaceId}/affiliates`);
  await expect(page.getByText(email)).toBeVisible();

  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(
    /^affiliates-\d{4}-\d{2}-\d{2}\.csv$/,
  );
  const path = await download.path();
  const text = await readFile(path, "utf8");
  const [header, row] = text.split("\r\n");
  expect(header).toBe(
    "affiliate_id,program_id,program_name,name,email,status,applied_at,decided_at,referral_codes,custom_rate,paying_customers",
  );
  expect(row).toContain(email);
  expect(errors).toEqual([]);
});

test("the API reference is public and reads the API's document", async ({
  page,
}) => {
  await page.goto("/docs/api");
  await expect(
    page.getByRole("heading", { name: "Day One Partner API reference" }),
  ).toBeVisible();
  await expect(
    page.locator(
      'script[src^="https://cdn.jsdelivr.net/npm/@scalar/api-reference@"]',
    ),
  ).toHaveCount(1);

  const document = await page.request.get("/openapi.json");
  expect(document.ok()).toBe(true);
  expect(await document.json()).toMatchObject({
    info: { title: "Day One Partner API" },
    components: { securitySchemes: { bearerAuth: { scheme: "bearer" } } },
  });
});
