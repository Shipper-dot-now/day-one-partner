import { expect, test } from "@playwright/test";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";
import { changeRole, joinWorkspace } from "./workspace-helpers.ts";

test("owners change roles and remove members with confirmation", async ({
  page,
  browser,
}, testInfo) => {
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("manage-owner"),
    company: "Team management",
  });
  const teammate = await joinWorkspace(browser, page, workspaceId);
  await page.goto(`/workspaces/${workspaceId}/team`);
  await changeRole(page, { email: teammate.email, role: "admin" });
  await teammate.page.goto(`/workspaces/${workspaceId}/settings`);
  await expect(teammate.page.getByLabel("Company name")).toHaveValue(
    "Team management",
  );
  const row = page
    .getByRole("listitem")
    .filter({ has: page.getByText(teammate.email, { exact: true }) });
  await page.screenshot({
    path: testInfo.outputPath("team-management.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("team-management-mobile.png"),
    fullPage: true,
  });
  await row.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(
    row.getByText("They will lose access", { exact: false }),
  ).toBeVisible();
  await row.getByRole("button", { name: "Keep member" }).click();
  await expect(row.getByRole("button", { name: "Remove member" })).toHaveCount(
    0,
  );
  await row.getByRole("button", { name: "Remove", exact: true }).click();
  await row.getByRole("button", { name: "Remove member" }).click();
  await expect(row).toHaveCount(0);
  await teammate.page.reload();
  await expect(teammate.page.getByRole("alert")).toBeVisible();
  await expect(teammate.page.getByLabel("Company name")).toHaveCount(0);
  expect(
    (
      await teammate.page.request.get(`/v1/workspaces/${workspaceId}/stripe`)
    ).status(),
  ).toBe(404);
  await teammate.context.close();
});

test("ownership can transfer before the former owner downgrades and leaves", async ({
  page,
  browser,
}) => {
  const ownerEmail = uniqueEmail("transfer-owner");
  const workspaceId = await signUpWithWorkspace(page, {
    email: ownerEmail,
    company: "Transfer workspace",
  });
  const teammate = await joinWorkspace(browser, page, workspaceId);
  await page.goto(`/workspaces/${workspaceId}/settings`);
  await expect(
    page.getByText("You are the only owner.", { exact: false }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Leave workspace", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("link", { name: "Make a teammate an owner" }).click();
  await changeRole(page, { email: teammate.email, role: "owner" });
  await changeRole(page, { email: ownerEmail, role: "member" });
  await expect(page.getByRole("button", { name: "Send invite" })).toHaveCount(
    0,
  );
  await page.goto(`/workspaces/${workspaceId}/settings`);
  await expect(page.getByLabel("Company name")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Leave workspace", exact: true })
    .click();
  await page.getByRole("button", { name: "Stay in workspace" }).click();
  await page
    .getByRole("button", { name: "Leave workspace", exact: true })
    .click();
  await page.getByRole("button", { name: "Confirm leave" }).click();
  await expect(page).toHaveURL("/onboarding");
  expect(
    (await page.request.get(`/v1/workspaces/${workspaceId}/stripe`)).status(),
  ).toBe(404);
  await page.goto(`/workspaces/${workspaceId}/team`);
  await expect(page.getByRole("alert")).toBeVisible();
  await teammate.page.goto(`/workspaces/${workspaceId}/team`);
  await expect(
    teammate.page.getByRole("button", { name: "Send invite" }),
  ).toBeVisible();
  await expect(
    teammate.page.getByText(ownerEmail, { exact: true }),
  ).toHaveCount(0);
  await teammate.context.close();
});

test("company rename validates input and refreshes workspace navigation", async ({
  page,
}, testInfo) => {
  const duplicateKeys: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes("Encountered two children with the same key"))
      duplicateKeys.push(message.text());
  });
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("rename-owner"),
    company: "Original Company",
  });
  const listed: { id: string }[] = await (
    await page.request.get("/api/auth/organization/list")
  ).json();
  expect(listed.map((workspace) => workspace.id)).toEqual([workspaceId]);
  await page
    .getByRole("link", { name: "Workspace settings", exact: true })
    .and(page.locator(`[href="/workspaces/${workspaceId}/settings"]`))
    .click();
  await expect(page).toHaveURL(`/workspaces/${workspaceId}/settings`);
  await page.getByLabel("Company name").fill("   ");
  await page.getByRole("button", { name: "Save company name" }).click();
  await expect(page.getByText("Enter your company name.")).toBeVisible();
  await page.getByLabel("Company name").fill("x".repeat(101));
  await page.getByRole("button", { name: "Save company name" }).click();
  await expect(page.getByText("Use at most 100 characters.")).toBeVisible();
  await page.getByLabel("Company name").fill(" Renamed Company ");
  await page.getByRole("button", { name: "Save company name" }).click();
  await expect(page.getByText("Company name updated.")).toBeVisible();
  await expect(
    page.locator("header").getByText("Renamed Company", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Renamed Company Free plan" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Renamed Company Free plan" }).click();
  await expect(
    page.getByRole("menuitem", { name: "Renamed Company" }),
  ).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.getByLabel("Company name")).toHaveValue("Renamed Company");
  await page.screenshot({
    path: testInfo.outputPath("workspace-settings.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("workspace-settings-mobile.png"),
    fullPage: true,
  });
  expect(duplicateKeys).toEqual([]);
});
