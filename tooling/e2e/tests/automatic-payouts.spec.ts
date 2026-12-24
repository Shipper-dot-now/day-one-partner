import { createDb, payoutAccounts } from "@dop/db";
import { testDatabaseUrl } from "@dop/db/testing";
import { createTokenCipher } from "@dop/stripe";
import { expect, test } from "@playwright/test";
import { signUp, signUpWithWorkspace, uniqueEmail } from "./helpers.ts";
import { seedCommissions } from "./seed.ts";

/** The API's TOKEN_ENCRYPTION_KEY in playwright.config.ts. */
const cipher = createTokenCipher(Buffer.alloc(32, 1).toString("base64"));

// Off in this version (AUTOMATIC_PAYOUTS_RELEASED in @dop/payouts), even
// with AUTOMATIC_PAYOUTS=on as here. Run it again once that's true.
test.skip("a company connects PayPal, sends a batch with it, and the payout waits for PayPal", async ({
  page,
  browser,
}, info) => {
  test.slow();
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("auto-owner"),
    company: "Auto Payouts Co",
  });
  const slug = `auto-${Date.now()}`;
  await page.request.post(`/v1/workspaces/${workspaceId}/programs`, {
    data: {
      name: "Auto Partners",
      slug,
      websiteUrl: "https://auto.example",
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
    email: uniqueEmail("auto-ada"),
    next: "/portal",
  });
  await affiliate.waitForURL((url) => url.pathname === "/portal");
  await affiliate.request.post(`/v1/programs/${slug}/applications`, {
    data: {},
  });
  await affiliate.request.put("/v1/me/payout-profile", {
    data: {
      method: "paypal",
      email: "ada@pay.example",
      accountName: "Ada Lovelace",
    },
  });
  await context.close();
  await seedCommissions(workspaceId, [{ amount: 980n, paidDaysAgo: 40 }]);

  await page.goto(`/workspaces/${workspaceId}/payouts`);
  const card = page.getByText("Automatic payouts", { exact: true });
  await expect(card).toBeVisible();
  // The form checks both values are there before asking PayPal.
  await page.getByRole("button", { name: "Connect PayPal" }).click();
  await expect(page.getByText("Paste the app's client ID.")).toBeVisible();
  await page.screenshot({
    path: info.outputPath("automatic-payouts.png"),
    fullPage: true,
  });

  // Connected as if PayPal had accepted the app's credentials.
  const database = createDb(testDatabaseUrl("e2e"));
  try {
    await database.db.insert(payoutAccounts).values({
      workspaceId,
      provider: "paypal",
      livemode: false,
      accountId: "APP-E2E",
      credentialsCiphertext: cipher.encrypt(
        JSON.stringify({ clientId: "unused", clientSecret: "unused" }),
      ),
    });
  } finally {
    await database.close();
  }
  await page.reload();
  await expect(page.getByText("PayPal connected")).toBeVisible();
  await page.getByLabel("Pay automatically").selectOption("28");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Automatic payouts are on")).toBeVisible();
  await expect(page.getByText(/Next run: \d{4}-\d{2}-28/)).toBeVisible();

  await page.getByRole("button", { name: "Create payout" }).click();
  await expect(page.getByText("Payout created")).toBeVisible();
  await page.getByRole("button", { name: "Send 1 with PayPal" }).click();
  await page.getByRole("button", { name: "Send now" }).click();
  await expect(page.getByText("Sending 1 payout with PayPal")).toBeVisible();
  // Settled by PayPal's answer only: no buttons to settle it by hand.
  await expect(page.getByText("Sending with PayPal…")).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark paid" })).toHaveCount(0);
  // Nor in a file someone could pay again.
  await expect(page.getByRole("button", { name: "PayPal file" })).toHaveCount(
    0,
  );
  await expect(page.getByText("Sending", { exact: true })).toBeVisible();
  await page.screenshot({
    path: info.outputPath("sending-with-paypal.png"),
    fullPage: true,
  });
});
