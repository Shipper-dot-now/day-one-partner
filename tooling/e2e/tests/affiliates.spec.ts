import { expect, test } from "@playwright/test";
import {
  confirmEmail,
  PASSWORD,
  signUpWithWorkspace,
  uniqueEmail,
} from "./helpers.ts";

test("an affiliate applies, the company approves, and they get their link", async ({
  page,
  browser,
}) => {
  // Two people across five pages: more than the default budget on a dev server.
  test.slow();
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("owner"),
    company: "Acme Analytics",
  });
  const slug = `acme-${Date.now()}`;

  // The company sets up its program.
  await page.goto(`/workspaces/${workspaceId}/program`);
  await page.getByLabel("Program name").fill("Acme Partners");
  await page.getByLabel("Sign-up page address").fill(slug);
  await page.getByLabel("Your website").fill("https://acme.example");
  await page.getByLabel("Percentage").fill("25");
  await page.getByRole("button", { name: "Create program" }).click();
  await expect(page.getByText("Program created")).toBeVisible();

  // An affiliate finds the public sign-up page, creates an account, applies.
  const context = await browser.newContext();
  const affiliate = await context.newPage();
  await affiliate.goto(`/join/${slug}`);
  await expect(
    affiliate.getByText("earn 25% of every payment for 12 months"),
  ).toBeVisible();
  await affiliate
    .getByRole("button", { name: "Create an account to apply" })
    .click();
  const adaEmail = uniqueEmail("ada");
  await affiliate.getByLabel("Your name").fill("Ada Lovelace");
  await affiliate.getByLabel("Work email").fill(adaEmail);
  await affiliate.getByLabel("Password").fill(PASSWORD);
  await affiliate.getByRole("button", { name: "Create account" }).click();
  // The code we email brings them back to apply.
  await confirmEmail(affiliate, adaEmail);
  await affiliate.getByLabel(/How will you promote/).fill("My newsletter");
  await affiliate.getByRole("button", { name: "Apply to join" }).click();
  await expect(
    affiliate.getByText("Your application is being reviewed."),
  ).toBeVisible();

  // The company approves them.
  await page.goto(`/workspaces/${workspaceId}/affiliates`);
  await expect(page.getByText("“My newsletter”")).toBeVisible();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("button", { name: "Suspend" })).toBeVisible();

  // Their portal now shows the link to share.
  await affiliate.goto("/portal");
  await expect(
    affiliate.getByText("https://acme.example/?via=ada-lovelace"),
  ).toBeVisible();
  await context.close();
});

test("an unknown program's sign-up page says so", async ({ page }) => {
  await page.goto("/join/no-such-program");
  await expect(
    page.getByRole("heading", { name: "We couldn't find that program" }),
  ).toBeVisible();
});
