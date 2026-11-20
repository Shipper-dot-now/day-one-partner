import { expect, test } from "@playwright/test";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

test("the Stripe App isn't offered until it's published, and its hand-off is signed", async ({
  page,
}) => {
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("stripe"),
    company: "Stripe Co",
  });

  await page.goto(`/workspaces/${workspaceId}/settings/stripe`);
  // One provider shows at a time; Stripe first while none is connected.
  await expect(page.getByRole("tab")).toHaveText(["Stripe", "Paddle", "Polar"]);
  await expect(page.getByText("Not connected")).toHaveCount(1);
  await expect(page.getByText("Paste a restricted key")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Install the app" }),
  ).toHaveCount(0);

  // The route behind the button still works for when it comes back.
  const response = await page.request.post(
    `/v1/workspaces/${workspaceId}/stripe/connect`,
  );
  expect(response.ok()).toBe(true);
  const target = new URL((await response.json()).url);
  expect(target.origin).toBe("https://marketplace.stripe.com");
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
  await expect(page.getByText("Not connected")).toHaveCount(1);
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
