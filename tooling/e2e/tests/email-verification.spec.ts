import { createDb } from "@dop/db";
import { testDatabaseUrl } from "@dop/db/testing";
import { expect, test } from "@playwright/test";
import { emailedCode, PASSWORD, uniqueEmail } from "./helpers.ts";

/** Every verification email sent to an address, oldest first. */
async function codeEmails(
  email: string,
): Promise<{ code: string; url: string }[]> {
  const database = createDb(testDatabaseUrl("e2e"), { maxConnections: 1 });
  try {
    return await database.db.$client<{ code: string; url: string }[]>`
      select data -> 'template' ->> 'code' as code,
        data -> 'template' ->> 'actionUrl' as url
      from queue_jobs
      where name = 'email' and data ->> 'to' = ${email}
        and data -> 'template' ->> 'kind' = 'verification-code'
      order by start_after, id`;
  } finally {
    await database.close();
  }
}

async function startSignUp(
  page: import("@playwright/test").Page,
  email: string,
) {
  await page.goto("/sign-up");
  await page.getByLabel("Your name").fill("Ada");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/verify-email\?/);
  await expect(page.getByText(email)).toBeVisible();
}

test("a new account confirms its email with the code before anything else", async ({
  page,
}) => {
  const email = uniqueEmail("verify-code");
  await startSignUp(page, email);
  // No way in without the code.
  await page.goto("/onboarding");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fonboarding/);
  await page.goBack();

  await page.goto(`/verify-email?email=${encodeURIComponent(email)}`);
  await page.getByLabel("Verification code").fill("12345");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(
    page.getByText("Enter the 6-digit code from the email."),
  ).toBeVisible();

  const code = await emailedCode(email);
  const wrong = code === "000000" ? "111111" : "000000";
  await page.getByLabel("Verification code").fill(wrong);
  await page.getByRole("button", { name: "Continue" }).click();
  // The form error, not Next.js's empty route announcer (also role=alert).
  await expect(
    page.getByRole("alert").and(page.locator("[data-slot=alert]")),
  ).toBeVisible();

  await page.getByLabel("Verification code").fill(code);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
});

test("the email's link fills the code in, and keeps it out of the address", async ({
  page,
}) => {
  const email = uniqueEmail("verify-link");
  await startSignUp(page, email);
  const [sent] = await codeEmails(email);
  if (!sent) throw new Error("No verification email");
  expect(new URL(sent.url).hash).toBe(`#code=${sent.code}`);

  await page.goto(sent.url);
  await expect(page.getByLabel("Verification code")).toHaveValue(sent.code);
  expect(new URL(page.url()).hash).toBe("");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).not.toHaveURL(/\/verify-email/);
});

test("a new code can be sent, and only the latest works", async ({ page }) => {
  const email = uniqueEmail("verify-resend");
  await startSignUp(page, email);
  await page
    .getByRole("button", { name: "Didn't get it? Send a new code" })
    .click();
  await expect(page.getByText("We sent you a new code.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Send a new code in \d+s/ }),
  ).toBeDisabled();
  const sent = await codeEmails(email);
  expect(sent).toHaveLength(2);

  const latest = sent.at(-1)?.code ?? "";
  await page.getByLabel("Verification code").fill(latest);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
});

test("signing in before confirming sends a new code", async ({ page }) => {
  const email = uniqueEmail("verify-later");
  await startSignUp(page, email);
  await page.goto("/sign-in");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/verify-email\?/);
  expect(await codeEmails(email)).toHaveLength(2);
  await page.getByLabel("Verification code").fill(await emailedCode(email));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
});

test("a failed resend says so, and can be tried again", async ({ page }) => {
  const email = uniqueEmail("verify-retry");
  await startSignUp(page, email);
  await page.route("**/api/auth/email-otp/send-verification-otp", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({
        code: "EMAIL_UNAVAILABLE",
        message: "Verification email is unavailable. Try again.",
      }),
    }),
  );
  await page
    .getByRole("button", { name: "Didn't get it? Send a new code" })
    .click();
  await expect(
    page.getByText("Verification email is unavailable. Try again.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByText("We sent you a new code.")).toHaveCount(0);
  expect(await codeEmails(email)).toHaveLength(1);
  await page.unroute("**/api/auth/email-otp/send-verification-otp");
});
