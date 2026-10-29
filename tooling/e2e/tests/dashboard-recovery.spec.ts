import { expect, test } from "@playwright/test";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

const panels = [
  {
    path: "program",
    endpoint: "programs",
    error: "Couldn't load the program",
    recovered: "Create program",
  },
  {
    path: "affiliates",
    endpoint: "programs",
    error: "Couldn't load the program",
    recovered: "Set up program",
  },
  {
    path: "settings/stripe",
    endpoint: "stripe",
    error: "Couldn't load the Stripe connection",
    recovered: "Connect with key",
  },
];

for (const panel of panels) {
  for (const status of [500, 403]) {
    test(`${panel.path} recovers from ${status} with a local retry`, async ({
      page,
    }) => {
      const id = await signUpWithWorkspace(page, {
        email: uniqueEmail("recovery"),
        company: "Recovery Co",
      });
      const endpoint = `**/v1/workspaces/${id}/${panel.endpoint}`;
      await page.route(endpoint, (route) =>
        route.fulfill({ status, json: { error: "Unavailable" } }),
      );
      await page.goto(`/workspaces/${id}/${panel.path}`);
      await expect(page.locator('[data-slot="alert"]')).toContainText(
        panel.error,
      );
      await expect(
        page.getByRole("button", { name: panel.recovered, exact: true }),
      ).toBeHidden();
      await page.unroute(endpoint);
      await page
        .getByRole("button", { name: "Try again", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: panel.recovered, exact: true }),
      ).toBeVisible();
      await expect(page.locator('[data-slot="alert"]')).toBeHidden();
    });
  }
}

for (const status of [500, 403]) {
  test(`affiliate list recovers from ${status} without hiding the signup link`, async ({
    page,
  }) => {
    const id = await signUpWithWorkspace(page, {
      email: uniqueEmail("affiliates-recovery"),
      company: "Affiliate Recovery Co",
    });
    await page.goto(`/workspaces/${id}/program`);
    await page.getByLabel("Program name").fill("Recovery Partners");
    await page
      .getByLabel("Sign-up page address")
      .fill(`recovery-${Date.now()}`);
    await page.getByLabel("Your website").fill("https://recovery.example");
    await page.getByRole("button", { name: "Create program" }).click();
    await expect(page.getByText("Program created")).toBeVisible();
    const endpoint = `**/v1/workspaces/${id}/programs/*/affiliates?*`;
    await page.route(endpoint, (route) =>
      route.fulfill({ status, json: { error: "Unavailable" } }),
    );
    await page.goto(`/workspaces/${id}/affiliates`);
    await expect(page.locator('[data-slot="alert"]')).toContainText(
      "Couldn't load affiliates",
    );
    await expect(
      page.getByText("Invite affiliates", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("No one has applied yet.")).toBeHidden();
    await page.unroute(endpoint);
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await expect(page.getByText("No one has applied yet.")).toBeVisible();
    await expect(page.locator('[data-slot="alert"]')).toBeHidden();
  });
}

test("cached program data remains visible after a background read fails", async ({
  page,
}) => {
  const id = await signUpWithWorkspace(page, {
    email: uniqueEmail("cached-recovery"),
    company: "Cached Recovery Co",
  });
  await page.goto(`/workspaces/${id}/program`);
  await expect(
    page.getByRole("button", { name: "Create program" }),
  ).toBeVisible();
  await page.clock.install();
  await page.clock.fastForward(31_000);
  let failures = 0;
  await page.route(`**/v1/workspaces/${id}/programs`, (route) => {
    failures += 1;
    return route.fulfill({ status: 500, json: { error: "Unavailable" } });
  });
  await page.locator(`a[href="/workspaces/${id}/affiliates"]`).click();
  await page.clock.runFor(2_000);
  await expect.poll(() => failures).toBe(2);
  await expect(
    page.getByRole("button", { name: "Set up program" }),
  ).toBeVisible();
  await expect(page.locator('[data-slot="alert"]')).toBeHidden();
});
