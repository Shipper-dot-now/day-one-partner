import { type Browser, expect, type Page } from "@playwright/test";
import { confirmEmailByApi, PASSWORD, uniqueEmail } from "./helpers.ts";

/** Join through real auth endpoints; tests exercise management through the UI. */
export async function joinWorkspace(
  browser: Browser,
  owner: Page,
  workspaceId: string,
) {
  const email = uniqueEmail("workspace-teammate");
  const invite = await owner.request.post(
    "/api/auth/organization/invite-member",
    {
      data: { organizationId: workspaceId, email, role: "member" },
      headers: { Origin: "http://localhost:3200" },
    },
  );
  expect(invite.ok()).toBe(true);
  const invitation: { id: string } = await invite.json();
  const context = await browser.newContext({
    baseURL: "http://localhost:3200",
  });
  const registered = await context.request.post("/api/auth/sign-up/email", {
    data: { email, name: "Tobi Teammate", password: PASSWORD },
    headers: { Origin: "http://localhost:3200" },
  });
  expect(registered.ok()).toBe(true);
  await confirmEmailByApi(context.request, {
    email,
    origin: "http://localhost:3200",
  });
  const joined = await context.request.post(
    "/api/auth/organization/accept-invitation",
    {
      data: { invitationId: invitation.id },
      headers: { Origin: "http://localhost:3200" },
    },
  );
  expect(joined.ok()).toBe(true);
  return { context, page: await context.newPage(), email };
}

export async function changeRole(
  page: Page,
  values: { email: string; role: string },
) {
  const row = page
    .getByRole("listitem")
    .filter({ has: page.getByText(values.email, { exact: true }) });
  await row.getByRole("combobox").selectOption(values.role);
  await row.getByRole("button", { name: "Save role" }).click();
  await expect(row.getByText(values.role, { exact: true })).toBeVisible();
}
