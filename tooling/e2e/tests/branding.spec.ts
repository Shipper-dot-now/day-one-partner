import { expect, test } from "@playwright/test";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

/** A real 1x1 PNG, small enough for any logo limit. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

test("a company's logo and colour show on its sign-up page", async ({
  page,
  browser,
}) => {
  test.slow();
  const company = "Branded Co";
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("brand-owner"),
    company,
  });
  const slug = `branded-${Date.now()}`;
  await page.goto(`/workspaces/${workspaceId}/program`);
  await page.getByLabel("Program name").fill("Branded Partners");
  await page.getByLabel("Sign-up page address").fill(slug);
  await page.getByLabel("Your website").fill("https://branded.example");
  await page.getByLabel("Percentage").fill("20");
  await page.getByRole("button", { name: "Create program" }).click();
  await expect(page.getByText("Program created")).toBeVisible();

  // The owner sets a logo and an orange for the buttons.
  await page.goto(`/workspaces/${workspaceId}/settings`);
  await page
    .getByLabel("Logo file")
    .setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByRole("button", { name: "Remove logo" })).toBeVisible();
  await page.getByLabel("Button colour").fill("#ff6600");
  await page.getByRole("button", { name: "Save colour" }).click();
  await expect(page.getByText("Colour saved.")).toBeVisible();

  // A visitor sees them: the logo in place of the name, black text on orange.
  const context = await browser.newContext();
  const visitor = await context.newPage();
  await visitor.goto(`/join/${slug}`);
  await expect(visitor.getByRole("img", { name: company })).toBeVisible();
  const apply = visitor.getByRole("button", {
    name: "Create an account to apply",
  });
  await expect(apply).toHaveCSS("background-color", "rgb(255, 102, 0)");
  await expect(apply).toHaveCSS("color", "rgb(0, 0, 0)");
  const logo = await visitor.request.get(`/v1/brands/${workspaceId}/logo`);
  expect(logo.headers()["content-type"]).toBe("image/png");
  await context.close();
});
