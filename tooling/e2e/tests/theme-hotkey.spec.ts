import { expect, test } from "@playwright/test";

test("theme shortcut ignores malformed events and typing during password recovery", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem("theme", "light"));
  await page.goto("/forgot-password");
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText("Enter a valid email address.")).toBeVisible();

  await page.evaluate(() => {
    window.dispatchEvent(new Event("keydown", { bubbles: true }));
  });
  const email = page.getByLabel("Work email");
  await email.focus();
  await page.keyboard.press("d");
  await expect(email).toHaveValue("d");
  await expect(page.locator("html")).toHaveClass(/light/);
  await email.blur();

  await page.keyboard.press("d");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.keyboard.press("Shift+D");
  await expect(page.locator("html")).toHaveClass(/light/);
  await page.keyboard.press("Control+d");
  await expect(page.locator("html")).toHaveClass(/light/);
  await email.fill("not-an-email");
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText("Enter a valid email address.")).toBeVisible();
  expect(errors).toEqual([]);
});
