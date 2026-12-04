import { createDb, customDomains } from "@dop/db";
import { testDatabaseUrl } from "@dop/db/testing";
import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

/**
 * The dashboard on 127.0.0.1 stands in for a company's own domain: it's
 * another hostname for the same app, as partners.acme.com would be.
 */
const SITE = "127.0.0.1";

/** Points SITE at the workspace, as an active custom domain. */
async function serveOnSite(workspaceId: string) {
  const { db, close } = createDb(testDatabaseUrl("e2e"), { maxConnections: 1 });
  try {
    await db.delete(customDomains).where(eq(customDomains.hostname, SITE));
    await db
      .insert(customDomains)
      .values({ workspaceId, hostname: SITE, status: "active" });
  } finally {
    await close();
  }
}

/** The latest sign-in code emailed for a company's portal. */
async function siteCode(email: string): Promise<string> {
  const { db, close } = createDb(testDatabaseUrl("e2e"), { maxConnections: 1 });
  try {
    const [row] = await db.$client<{ code: string }[]>`
      select data -> 'template' ->> 'code' as code from queue_jobs
      where name = 'email' and data ->> 'to' = ${email}
        and data -> 'template' ->> 'kind' = 'site-sign-in-code'
      order by start_after desc, id desc limit 1`;
    if (!row) throw new Error(`No sign-in code emailed to ${email}`);
    return row.code;
  } finally {
    await close();
  }
}

test("an affiliate applies and uses the company's portal on its own domain", async ({
  page,
  browser,
}) => {
  test.slow();
  const company = "Portal Co";
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("portal-owner"),
    company,
  });
  const slug = `portal-${Date.now()}`;
  await page.goto(`/workspaces/${workspaceId}/program`);
  await page.getByLabel("Program name").fill("Portal Partners");
  await page.getByLabel("Sign-up page address").fill(slug);
  await page.getByLabel("Your website").fill("https://portal.example");
  await page.getByLabel("Percentage").fill("20");
  await page.getByRole("button", { name: "Create program" }).click();
  await expect(page.getByText("Program created")).toBeVisible();
  const brand = await page.request.put(`/v1/workspaces/${workspaceId}/brand`, {
    data: { color: "#ff6600" },
  });
  expect(brand.ok()).toBe(true);
  await serveOnSite(workspaceId);

  // A visitor applies on the company's domain, with no password.
  const context = await browser.newContext();
  const visitor = await context.newPage();
  const site = `http://${SITE}:3200`;
  await visitor.goto(`${site}/apply/${slug}`);
  await expect(visitor.getByText(company).first()).toBeVisible();
  const email = uniqueEmail("site-ada");
  await visitor.getByLabel("Your name").fill("Ada Lovelace");
  await visitor.getByLabel("Email").fill(email);
  const apply = visitor.getByRole("button", { name: "Apply" });
  await expect(apply).toHaveCSS("background-color", "rgb(255, 102, 0)");
  await apply.click();
  await expect(visitor.getByLabel("Code")).toBeVisible();
  await visitor.getByLabel("Code").fill(await siteCode(email));
  await visitor.getByRole("button", { name: "Continue" }).click();

  // Their portal, on the same domain, in the company's colours.
  await expect(visitor).toHaveURL(`${site}/dashboard`);
  await expect(
    visitor.getByRole("heading", { name: "Your affiliate account" }),
  ).toBeVisible();
  await expect(visitor.getByText(company).first()).toBeVisible();
  await expect(
    visitor.getByText("Your application is being reviewed."),
  ).toBeVisible();

  // It's no Day One Partner session: the dashboard's portal still asks to sign in.
  const me = await visitor.request.get(`${site}/v1/me/memberships`);
  expect(me.status()).toBe(401);

  // Signing out, then back in with a new code.
  await visitor.getByRole("button", { name: "Sign out" }).click();
  await visitor.getByLabel("Email").fill(email);
  await visitor.getByRole("button", { name: "Email me a code" }).click();
  await expect(visitor.getByLabel("Code")).toBeVisible();
  await visitor.getByLabel("Code").fill(await siteCode(email));
  await visitor.getByRole("button", { name: "Continue" }).click();
  await expect(
    visitor.getByRole("heading", { name: "Your affiliate account" }),
  ).toBeVisible();
  await context.close();
});
