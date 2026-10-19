import { expect, type Page, test } from "@playwright/test";
import { signUp, signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

/** The pending invitation's id, read as the owner from the auth API. */
async function invitationIdFor(page: Page, workspaceId: string, email: string) {
  const response = await page.request.get(
    `/api/auth/organization/get-full-organization?organizationId=${workspaceId}`,
  );
  expect(response.ok()).toBe(true);
  const workspace: { invitations: { id: string; email: string }[] } =
    await response.json();
  const invitation = workspace.invitations.find((i) => i.email === email);
  if (!invitation) throw new Error(`No invitation for ${email}`);
  return invitation.id;
}

test("an invited teammate joins as a member with read-only access", async ({
  page,
  browser,
}) => {
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("owner"),
    company: "Team Co",
  });
  const teammate = uniqueEmail("teammate");

  await page.goto(`/workspaces/${workspaceId}/team`);
  await page.getByLabel("Email").fill(teammate);
  await page.getByRole("button", { name: "Send invite" }).click();
  await expect(page.getByText(`Invitation sent to ${teammate}`)).toBeVisible();
  const invitationId = await invitationIdFor(page, workspaceId, teammate);

  // The teammate arrives from the email link in a browser of their own.
  const context = await browser.newContext();
  const invitee = await context.newPage();
  await invitee.goto(`/invitations/${invitationId}`);
  await expect(invitee).toHaveURL(/\/sign-in\?next=/);
  await signUp(invitee, {
    name: "Tobi Teammate",
    email: teammate,
    next: `/invitations/${invitationId}`,
  });
  await expect(
    invitee.getByRole("heading", { name: "Join Team Co" }),
  ).toBeVisible();
  await invitee.getByRole("button", { name: "Accept invitation" }).click();
  await expect(invitee).toHaveURL(`/workspaces/${workspaceId}`);

  await invitee.goto(`/workspaces/${workspaceId}/settings/stripe`);
  await expect(
    invitee.getByText("Ask an owner or admin to connect Stripe."),
  ).toBeVisible();
  await expect(
    invitee.getByRole("button", { name: "Install the app" }),
  ).toHaveCount(0);
  await context.close();
});
