import { createDb } from "@dop/db";
import { testDatabaseUrl } from "@dop/db/testing";
import { expect, test } from "@playwright/test";
import { signUp, uniqueEmail } from "./helpers.ts";

async function verificationLinks(email: string): Promise<string[]> {
  const database = createDb(testDatabaseUrl("e2e"), { maxConnections: 1 });
  try {
    const rows = await database.db.$client<{ url: string }[]>`
      select data -> 'template' ->> 'actionUrl' as url from pgboss.job
      where name = 'email' and data ->> 'to' = ${email}
        and data -> 'template' ->> 'kind' = 'verification'`;
    return rows.map((row) => row.url);
  } finally {
    await database.close();
  }
}

test("resends verification and shows verified state after following the email", async ({
  page,
}) => {
  const email = uniqueEmail("verify-account");
  await signUp(page, { name: "Ada", email });
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.goto("/settings/account");
  await expect(page.getByText("Not verified", { exact: true })).toBeVisible();
  const initial = await verificationLinks(email);
  expect(initial).toHaveLength(1);
  await page.getByRole("button", { name: "Resend verification email" }).click();
  await expect(
    page.getByText("Check your inbox for a verification email."),
  ).toBeVisible();
  const links = await verificationLinks(email);
  expect(links).toHaveLength(2);
  const resent = links.find(
    (link) =>
      new URL(link).searchParams.get("callbackURL") === "/settings/account",
  );
  if (!resent) throw new Error("Verification resend missing");
  await page.goto(resent);
  await expect(page).toHaveURL("/settings/account");
  await expect(page.getByText("Verified", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Resend verification email" }),
  ).toHaveCount(0);
  await expect(
    page.getByLabel("Email address", { exact: true }),
  ).toBeDisabled();
  await page.reload();
  await expect(page.getByText("Verified", { exact: true })).toBeVisible();
});

test("failed resend remains recoverable without claiming an email was sent", async ({
  page,
}) => {
  const email = uniqueEmail("verify-retry");
  await signUp(page, { name: "Ada", email });
  await expect(page).toHaveURL(/\/onboarding$/);
  await page.goto("/settings/account");
  await page.route("**/api/auth/send-verification-email", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({
        code: "EMAIL_UNAVAILABLE",
        message: "Verification email is unavailable. Try again.",
      }),
    }),
  );
  await page.getByRole("button", { name: "Resend verification email" }).click();
  await expect(
    page.getByText("Verification email is unavailable. Try again.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Check your inbox for a verification email."),
  ).toHaveCount(0);
  expect(await verificationLinks(email)).toHaveLength(1);
  await page.unroute("**/api/auth/send-verification-email");
  await page.getByRole("button", { name: "Resend verification email" }).click();
  await expect(
    page.getByText("Check your inbox for a verification email."),
  ).toBeVisible();
  expect(await verificationLinks(email)).toHaveLength(2);
});
