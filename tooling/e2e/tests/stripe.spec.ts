import { expect, test } from "@playwright/test";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

test("connecting sends the owner to Stripe with signed state", async ({
  page,
}) => {
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("stripe"),
    company: "Stripe Co",
  });
  // Stand in for Stripe's install page; the test only checks the hand-off.
  await page.route("https://marketplace.stripe.com/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<h1>Stripe</h1>" }),
  );

  await page.goto(`/workspaces/${workspaceId}/settings/stripe`);
  await expect(page.getByText("Not connected")).toBeVisible();
  await page.getByRole("button", { name: "Install the app" }).click();

  await expect(page).toHaveURL(/^https:\/\/marketplace\.stripe\.com\//);
  const target = new URL(page.url());
  expect(target.searchParams.get("state")).toBeTruthy();
  expect(target.searchParams.get("redirect_uri")).toBe(
    "http://localhost:3200/v1/stripe/oauth/callback",
  );
});

test("a forged Stripe callback is rejected", async ({ page }) => {
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("forged"),
    company: "Forged Co",
  });

  await page.goto("/v1/stripe/oauth/callback?code=ac_forged&state=forged");

  // The state can't be verified, so it can't name a workspace either.
  await expect(page).toHaveURL(
    "/settings/stripe?status=error&reason=invalid_state",
  );
  await expect(
    page.getByRole("heading", { name: "That connection link has expired" }),
  ).toBeVisible();
  await page.goto(`/workspaces/${workspaceId}/settings/stripe`);
  await expect(page.getByText("Not connected")).toBeVisible();
});

test("a pasted key that isn't a restricted key is explained, not sent", async ({
  page,
}) => {
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("key"),
    company: "Key Co",
  });
  await page.goto(`/workspaces/${workspaceId}/settings/stripe`);
  await expect(
    page.getByRole("button", { name: /Create the key in Stripe/ }),
  ).toHaveAttribute("href", /apikeys\/create\?name=Day\+One\+Partner/);

  await page.getByLabel("Restricted key").fill("sk_test_full_secret_key");
  await page.getByRole("button", { name: "Connect with key" }).click();
  await expect(
    page.getByText("Paste the key that starts with rk_."),
  ).toBeVisible();
});
