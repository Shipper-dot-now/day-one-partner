import { createDb, providerConnections } from "@dop/db";
import { testDatabaseUrl } from "@dop/db/testing";
import { createTokenCipher } from "@dop/stripe";
import { expect, test } from "@playwright/test";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

/** The API's TOKEN_ENCRYPTION_KEY in playwright.config.ts. */
const cipher = createTokenCipher(Buffer.alloc(32, 1).toString("base64"));

test("Paddle and Polar sit beside Stripe, and check a key's shape before sending it", async ({
  page,
}, info) => {
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("providers"),
    company: "Provider Co",
  });
  await page.goto(`/workspaces/${workspaceId}/settings/stripe`);
  await expect(page.getByRole("heading", { name: "Payments" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Payments" })).toBeVisible();

  await page.getByRole("tab", { name: "Paddle" }).click();
  const paddleKey = page.getByLabel("API key", { exact: true });
  await paddleKey.fill("sk_live_not_paddle");
  await page.getByRole("button", { name: "Connect Paddle" }).click();
  await expect(
    page.getByText("Paste the key that starts with pdl_."),
  ).toBeVisible();
  await expect(
    page.locator("a", { hasText: "Create the key in Paddle" }),
  ).toHaveAttribute(
    "href",
    "https://sandbox-vendors.paddle.com/settings/authentication",
  );

  await page.getByRole("tab", { name: "Polar" }).click();
  const polarToken = page.getByLabel("Organization access token");
  await polarToken.fill("not-a-token");
  await page.getByRole("button", { name: "Connect Polar" }).click();
  await expect(
    page.getByText("Paste the token that starts with polar_oat_."),
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("payments.png"),
    fullPage: true,
  });
});

test("a connected Paddle account shows who it is and can be disconnected", async ({
  page,
}, info) => {
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("paddle-connected"),
    company: "Paddle Co",
  });
  const database = createDb(testDatabaseUrl("e2e"));
  try {
    await database.db.insert(providerConnections).values({
      workspaceId,
      provider: "paddle",
      accountId: `slr_${workspaceId}`,
      accountName: "Paddle Co Ltd",
      livemode: false,
      apiKeyCiphertext: cipher.encrypt("pdl_sdbx_apikey_unused"),
      webhookId: "ntfset_e2e",
      webhookSecretCiphertext: cipher.encrypt("pdl_ntfset_unused"),
    });
  } finally {
    await database.close();
  }
  await page.goto(`/workspaces/${workspaceId}/settings/stripe`);
  await expect(page.getByText("Paddle Co Ltd")).toBeVisible();
  await expect(page.getByText("Connected", { exact: true })).toHaveCount(1);
  await expect(page.getByLabel("API key", { exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Disconnect" }).click();
  await expect(
    page.getByRole("alertdialog", { name: "Disconnect Paddle?" }),
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("paddle-connected.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Keep connected" }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);

  // Connecting a payment provider completes the overview's setup step.
  await page.goto(`/workspaces/${workspaceId}`);
  await expect(page.getByText("Connect payments")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Skip Create your program" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Skip Connect payments" }),
  ).toHaveCount(0);
});
