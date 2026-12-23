import { createDb } from "@dop/db";
import { testDatabaseUrl } from "@dop/db/testing";
import { expect, type Page, test } from "@playwright/test";
import {
  confirmEmailByApi,
  PASSWORD,
  signUpWithWorkspace,
  uniqueEmail,
} from "./helpers.ts";
import { changeRole, joinWorkspace } from "./workspace-helpers.ts";

async function createInvite(page: Page, workspaceId: string) {
  const email = uniqueEmail("renewed-invite");
  const response = await page.request.post(
    "/api/auth/organization/invite-member",
    {
      data: { organizationId: workspaceId, email, role: "admin" },
      headers: { Origin: "http://localhost:3200" },
    },
  );
  expect(response.ok()).toBe(true);
  const invitation: { id: string; expiresAt: string } = await response.json();
  return { ...invitation, email };
}

async function expireInvitation(id: string) {
  const database = createDb(testDatabaseUrl("e2e"));
  try {
    await database.db
      .$client`update invitation set expires_at = ${new Date(Date.now() - 1000).toISOString()} where id = ${id}`;
  } finally {
    await database.close();
  }
}

function invitationRow(page: Page, email: string) {
  return page
    .getByRole("listitem")
    .filter({ has: page.getByText(email, { exact: true }) })
    .filter({ has: page.getByText(/^(Pending|Expired)$/) });
}

test("owner can retry a failed resend, prevents duplicate actions, then cancels", async ({
  page,
}) => {
  const id = await signUpWithWorkspace(page, {
    email: uniqueEmail("owner"),
    company: "Resend Co",
  });
  const invitation = await createInvite(page, id);
  await expireInvitation(invitation.id);
  await page.goto(`/workspaces/${id}/team`);
  const row = invitationRow(page, invitation.email);
  await expect(row.getByText("Expired", { exact: true })).toBeVisible();
  const endpoint = "**/api/auth/organization/invite-member";
  let requests = 0;
  let release = () => {};
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(endpoint, async (route) => {
    requests += 1;
    await wait;
    await route.fulfill({
      status: 503,
      json: { message: "Couldn't queue the invitation. Try again." },
    });
  });
  await row.getByRole("button", { name: "Resend", exact: true }).click();
  await expect(row.getByRole("button", { name: "Queueing…" })).toBeDisabled();
  await expect(
    row.getByRole("button", { name: "Cancel", exact: true }),
  ).toBeDisabled();
  expect(requests).toBe(1);
  release();
  await expect(
    row.getByText("Couldn't queue the invitation. Try again."),
  ).toBeVisible();
  await page.unroute(endpoint);
  await row.getByRole("button", { name: "Resend", exact: true }).click();
  await expect(
    page.getByText(`Invitation email queued for ${invitation.email}`),
  ).toBeVisible();
  await expect(
    row.getByText("Couldn't queue the invitation. Try again."),
  ).toBeHidden();
  await row.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(row).toBeHidden();
});

test("expired invitation gets a renewed link, preserves admin access and removes stale row", async ({
  page,
  browser,
}) => {
  const id = await signUpWithWorkspace(page, {
    email: uniqueEmail("expiry-owner"),
    company: "Renewal Co",
  });
  const original = await createInvite(page, id);
  await expireInvitation(original.id);
  await page.goto(`/workspaces/${id}/team`);
  const row = invitationRow(page, original.email);
  await expect(row.getByText("Expired", { exact: true })).toBeVisible();
  await row.getByRole("button", { name: "Resend", exact: true }).click();
  await expect(
    page.getByText(`Invitation email queued for ${original.email}`),
  ).toBeVisible();
  await expect(row).toHaveCount(1);
  await expect(row.getByText("Pending", { exact: true })).toBeVisible();
  const workspaceResponse = await page.request.get(
    `/api/auth/organization/get-full-organization?organizationId=${id}`,
  );
  const workspace: { invitations: { id: string; email: string }[] } =
    await workspaceResponse.json();
  const renewed = workspace.invitations.find(
    (item) => item.email === original.email && item.id !== original.id,
  );
  if (!renewed) throw new Error("Renewed invitation missing");
  const context = await browser.newContext({
    baseURL: "http://localhost:3200",
  });
  try {
    const registered = await context.request.post("/api/auth/sign-up/email", {
      data: {
        email: original.email,
        name: "Renewed Admin",
        password: PASSWORD,
      },
      headers: { Origin: "http://localhost:3200" },
    });
    expect(registered.ok()).toBe(true);
    await confirmEmailByApi(context.request, {
      email: original.email,
      origin: "http://localhost:3200",
    });
    const invitee = await context.newPage();
    await invitee.goto(`/invitations/${renewed.id}`);
    await invitee.getByRole("button", { name: "Accept invitation" }).click();
    await expect(invitee).toHaveURL(`/workspaces/${id}`);
    await invitee.goto(`/workspaces/${id}/team`);
    await expect(
      invitee.getByRole("button", { name: "Send invite" }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page
        .getByRole("listitem")
        .filter({
          has: page.getByText(original.email, { exact: true }),
        })
        .filter({ has: page.getByText("Renewed Admin", { exact: true }) }),
    ).toBeVisible();
    await expect(row).toBeHidden();
  } finally {
    await context.close();
  }
});

test("members cannot see or resend invitations while an admin can", async ({
  page,
  browser,
}) => {
  const id = await signUpWithWorkspace(page, {
    email: uniqueEmail("role-owner"),
    company: "Role Co",
  });
  const teammate = await joinWorkspace(browser, page, id);
  const invitation = await createInvite(page, id);
  try {
    await teammate.page.goto(`/workspaces/${id}/team`);
    const row = invitationRow(teammate.page, invitation.email);
    // Better Auth gives invitations only to those who may manage them.
    await expect(
      teammate.page.getByText(teammate.email, { exact: true }).last(),
    ).toBeVisible();
    await expect(
      teammate.page.getByText(invitation.email, { exact: true }),
    ).toHaveCount(0);
    await page.goto(`/workspaces/${id}/team`);
    await changeRole(page, { email: teammate.email, role: "admin" });
    await teammate.page.reload();
    await row.getByRole("button", { name: "Resend", exact: true }).click();
    await expect(
      teammate.page.getByText(
        `Invitation email queued for ${invitation.email}`,
      ),
    ).toBeVisible();
  } finally {
    await teammate.context.close();
  }
});

test("invitation becomes expired while the team page stays open", async ({
  page,
}) => {
  const id = await signUpWithWorkspace(page, {
    email: uniqueEmail("live-expiry"),
    company: "Live Expiry Co",
  });
  const invitation = await createInvite(page, id);
  const database = createDb(testDatabaseUrl("e2e"));
  try {
    await database.db
      .$client`update invitation set expires_at = ${new Date(Date.now() + 30_000).toISOString()} where id = ${invitation.id}`;
  } finally {
    await database.close();
  }
  await page.clock.install();
  await page.goto(`/workspaces/${id}/team`);
  const row = invitationRow(page, invitation.email);
  await expect(row.getByText("Pending", { exact: true })).toBeVisible();
  await page.clock.fastForward(31_000);
  await expect(row.getByText("Expired", { exact: true })).toBeVisible();
});
