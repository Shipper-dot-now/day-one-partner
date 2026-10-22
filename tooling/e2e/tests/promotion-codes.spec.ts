import { expect, test } from "@playwright/test";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";
import { seedPromotionCode } from "./promotion-seed.ts";

for (const mobile of [false, true]) {
  test(`discount code controls validate and disable assignments (${mobile ? "mobile" : "desktop"})`, async ({
    page,
  }, testInfo) => {
    test.slow();
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const email = uniqueEmail("code-owner");
    const workspaceId = await signUpWithWorkspace(page, {
      email,
      company: "Discount Codes",
    });
    await seedPromotionCode(workspaceId, email);
    await page.goto(`/workspaces/${workspaceId}/affiliates`);
    await expect(page).toHaveURL(
      new RegExp(`/workspaces/${workspaceId}/affiliates$`),
    );
    await expect(page).toHaveTitle(/Day One Partner/);
    await page
      .getByRole("button", { name: "Discount codes", exact: true })
      .click();
    await expect(page.getByText("WELCOME20", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Hide discount codes" }),
    ).toHaveAttribute("aria-expanded", "true");
    await page
      .getByRole("button", { name: "Assign code", exact: true })
      .click();
    await expect(
      page.getByText(
        "Enter the promotion code ID from Stripe, starting with promo_.",
      ),
    ).toBeVisible();
    await page.getByLabel("Stripe promotion code ID").fill("promo_newcode");
    await page
      .getByRole("button", { name: "Assign code", exact: true })
      .click();
    await expect(
      page.getByText("Connect Stripe before assigning a discount code."),
    ).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath("discount-codes.png"),
      fullPage: true,
    });
    await page.getByRole("button", { name: "Disable WELCOME20" }).click();
    await expect(
      page.getByText("Code disabled", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Disabled", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Disable WELCOME20" }),
    ).toHaveCount(0);
    await page.reload();
    await page
      .getByRole("button", { name: "Discount codes", exact: true })
      .click();
    await expect(page.getByText("Disabled", { exact: true })).toBeVisible();
    await expect(page.locator("[data-nextjs-dialog-overlay]")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}
