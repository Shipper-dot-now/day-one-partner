import { clicks, createDb } from "@dop/db";
import { testDatabaseUrl } from "@dop/db/testing";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { signUp, signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

const API = "http://localhost:3201";

/** A workspace whose auto-approve program has one affiliate, "ada-lovelace". */
async function companyWithAda(page: Page, browser: Browser) {
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("owner"),
    company: "Acme Analytics",
  });
  const slug = `acme-${Date.now()}`;
  const created = await page.request.post(
    `/v1/workspaces/${workspaceId}/programs`,
    {
      data: {
        name: "Acme Partners",
        slug,
        websiteUrl: "https://acme.example",
        approval: "auto",
        commission: {
          reward: { type: "percentage", basisPoints: 2000 },
          duration: { type: "once" },
        },
      },
    },
  );
  expect(created.ok()).toBe(true);
  const context = await browser.newContext();
  const affiliate = await context.newPage();
  await signUp(affiliate, { name: "Ada Lovelace", email: uniqueEmail("ada") });
  await affiliate.waitForURL(/onboarding/);
  const applied = await affiliate.request.post(
    `/v1/programs/${slug}/applications`,
    { data: {} },
  );
  expect(applied.ok()).toBe(true);
  await context.close();
  return workspaceId;
}

async function ipHashOf(clickId: string): Promise<string | null> {
  const database = createDb(testDatabaseUrl("e2e"), { maxConnections: 1 });
  try {
    const [row] = await database.db
      .select({ ipHash: clicks.ipHash })
      .from(clicks)
      .where(eq(clicks.id, clickId));
    return row?.ipHash ?? null;
  } finally {
    await database.close();
  }
}

test("visitors' IPs reach the API only through the dashboard", async ({
  page,
  browser,
}) => {
  const workspaceId = await companyWithAda(page, browser);
  const body = JSON.stringify({ key: workspaceId, code: "ada-lovelace" });
  const click = async (url: string, headers: Record<string, string>) => {
    const response = await page.request.post(url, {
      headers: { "Content-Type": "text/plain", ...headers },
      data: body,
    });
    expect(response.ok()).toBe(true);
    const { clickId } = (await response.json()) as { clickId: string };
    return clickId;
  };

  // Through the dashboard: the visitor's address is kept, so
  // a second visit within the hour is the same click.
  const visitor = { "X-Forwarded-For": "203.0.113.9" };
  const first = await click("/v1/track/click", visitor);
  expect(await ipHashOf(first)).not.toBeNull();
  expect(await click("/v1/track/click", visitor)).toBe(first);
  // A caller's own X-Forwarded-For comes before the proxy's entry, and is
  // ignored: still the same visitor.
  expect(
    await click("/v1/track/click", {
      "X-Forwarded-For": "198.51.100.66, 203.0.113.9",
    }),
  ).toBe(first);
  expect(
    await click("/v1/track/click", { "X-Forwarded-For": "203.0.113.10" }),
  ).not.toBe(first);

  // Straight to the API with made-up headers: no address is believed.
  const forged = {
    "X-Forwarded-For": "203.0.113.9",
    "X-Dop-Client-Ip": "203.0.113.9",
    "X-Dop-Proxy-Secret": "guessed",
  };
  const direct = await click(`${API}/v1/track/click`, forged);
  expect(await ipHashOf(direct)).toBeNull();
});
