import { expect, test } from "@playwright/test";
import { signUp, signUpWithWorkspace, uniqueEmail } from "./helpers.ts";
import { seedCommissions } from "./seed.ts";

test("a company that imported an affiliate sees their payout details only once they share", async ({
  page,
  browser,
}) => {
  test.slow();
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("owner"),
    company: "Acme Analytics",
  });
  const base = `/v1/workspaces/${workspaceId}`;
  const program: { id: string } = await (
    await page.request.post(`${base}/programs`, {
      data: {
        name: "Acme Partners",
        slug: `acme-${Date.now()}`,
        websiteUrl: "https://acme.example",
        approval: "auto",
        commission: {
          reward: { type: "percentage", basisPoints: 2000 },
          duration: { type: "lifetime" },
        },
      },
    })
  ).json();
  const email = uniqueEmail("ada");
  const data = {
    source: "rewardful",
    sourceAccount: "old",
    programId: program.id,
    livemode: false,
    cutoverAt: "2026-01-01T00:00:00.000Z",
    promoters: [
      {
        id: "a1",
        email,
        name: "Ada Lovelace",
        status: "approved",
        codes: ["ada"],
        links: [],
      },
    ],
    customers: [],
    balances: [],
  };
  const context = await browser.newContext();
  const affiliate = await context.newPage();
  await signUp(affiliate, { name: "Ada Lovelace", email, next: "/portal" });
  await affiliate.waitForURL((url) => url.pathname === "/portal");
  const plan: { fingerprint: string } = await (
    await page.request.post(`${base}/migrations`, {
      data: { data, preview: true },
    })
  ).json();
  const imported = await page.request.post(`${base}/migrations`, {
    data: { data, preview: false, fingerprint: plan.fingerprint },
  });
  expect(imported.ok()).toBe(true);
  await seedCommissions(workspaceId, [{ amount: 980n, paidDaysAgo: 40 }]);

  await affiliate.goto("/portal");
  await affiliate.getByLabel("Account email").fill("ada@pay.example");
  await affiliate.getByLabel("Name on the account").fill("Ada Lovelace");
  await affiliate.getByRole("button", { name: "Save details" }).click();
  await expect(affiliate.getByText("Payout details saved")).toBeVisible();
  await page.goto(`/workspaces/${workspaceId}/payouts`);
  await expect(
    page.getByText("Hasn't shared payout details yet"),
  ).toBeVisible();
  await affiliate
    .getByRole("button", { name: "Share with Acme Analytics" })
    .click();
  await expect(affiliate.getByText("Shared with Acme Analytics")).toBeVisible();
  await expect(
    affiliate.getByRole("heading", { name: "Share your payout details" }),
  ).toBeHidden();
  await page.reload();
  await expect(page.getByText("PayPal · ada@pay.example")).toBeVisible();
});
