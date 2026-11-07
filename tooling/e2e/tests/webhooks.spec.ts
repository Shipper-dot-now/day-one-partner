import { expect, test } from "@playwright/test";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

test("an owner adds a webhook endpoint, sees its secret once and sends a test event", async ({
  page,
}) => {
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("owner"),
    company: "Hooks Co",
  });
  await page.getByRole("link", { name: "Webhooks" }).click();
  await expect(page).toHaveURL(`/workspaces/${workspaceId}/settings/webhooks`);
  await expect(page.getByText("No endpoints yet.")).toBeVisible();

  const url = page.getByLabel("Endpoint URL");
  await url.fill("http://localhost:4000/hook");
  await page.getByRole("button", { name: "Add endpoint" }).click();
  await expect(page.getByText("The address must use https.")).toBeVisible();

  await url.fill("https://hooks.example.com/dop");
  await page.getByLabel("Description (optional)").fill("Zapier");
  await page.getByRole("checkbox", { name: /commission\.created/ }).check();
  await page.getByRole("button", { name: "Add endpoint" }).click();
  await expect(
    page.getByText("Copy the signing secret now: you won't see it again"),
  ).toBeVisible();
  await expect(page.getByText(/^whsec_[A-Za-z0-9+/]{43}=$/)).toBeVisible();
  await expect(page.getByText("https://hooks.example.com/dop")).toBeVisible();
  await expect(page.getByText("Zapier · commission.created")).toBeVisible();

  // Shown once: gone after a reload.
  await page.reload();
  await expect(page.getByText("https://hooks.example.com/dop")).toBeVisible();
  await expect(page.getByText(/^whsec_/)).toHaveCount(0);

  await page.getByRole("button", { name: "Send test event" }).click();
  const log = page.getByRole("list", { name: "Recent deliveries" });
  await expect(log.getByText("webhook.test")).toBeVisible();
  // The e2e worker answers for the endpoint with a 204.
  await expect(log.getByText("delivered")).toBeVisible({ timeout: 20_000 });
  await expect(log.getByText("HTTP 204")).toBeVisible();

  await page.getByRole("button", { name: "Disable" }).click();
  await expect(page.getByText("Disabled", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete endpoint" }).click();
  await expect(page.getByText("No endpoints yet.")).toBeVisible();
});
