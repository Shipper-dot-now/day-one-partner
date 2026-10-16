import { expect, test } from "@playwright/test";

test("Continue with Google sends people to Google's account picker", async ({
  page,
}) => {
  // Stand in for Google; the test only checks the hand-off.
  await page.route("https://accounts.google.com/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<h1>Google</h1>" }),
  );

  await page.goto("/sign-up?next=%2Finvitations%2Finv_1");
  await page.getByRole("button", { name: "Continue with Google" }).click();

  await expect(page).toHaveURL(/^https:\/\/accounts\.google\.com\//);
  const target = new URL(page.url());
  expect(target.searchParams.get("client_id")).toBe(
    "e2e-google-client.apps.googleusercontent.com",
  );
  expect(target.searchParams.get("redirect_uri")).toBe(
    "http://localhost:3200/api/auth/callback/google",
  );
  expect(target.searchParams.get("prompt")).toBe("select_account");
});

test("a failed Google sign-in comes back to sign-in with an explanation", async ({
  page,
}) => {
  await page.goto("/api/auth/callback/google?state=forged&code=forged");

  await expect(page).toHaveURL(/\/sign-in\?error=/);
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Google sign-in didn't complete" }),
  ).toBeVisible();
});
