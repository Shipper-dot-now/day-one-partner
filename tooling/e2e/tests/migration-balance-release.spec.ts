import { expect, type Page, test } from "@playwright/test";
import { signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

test("releases a reconciled held opening balance and reverses it through the dashboard", async ({
  page,
}, info) => {
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("held-owner"),
    company: "Held balance rehearsal",
  });
  await importHeldBalance(page, workspaceId);
  await page.goto(`/workspaces/${workspaceId}/migrations`);
  await page
    .getByText("Import details, customer review and history", { exact: true })
    .click();
  await page.getByText("Opening balance corrections", { exact: true }).click();
  await expect(
    page.getByText("held1: 100 USD minor units · Held for review", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Release held balance", exact: true }),
  ).toBeDisabled();
  await page
    .getByLabel("Reconciliation evidence")
    .fill("Source pending period ended; old payouts stopped; no payment made.");
  await page
    .getByLabel(
      "I verified this amount is now due, has not been paid, and will not be paid by the old platform.",
      { exact: true },
    )
    .check();
  await page
    .getByRole("button", { name: "Release held balance", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Release held balance", exact: true }),
  ).toHaveCount(0);
  await verifyTotals(page, workspaceId, "100");
  await page.screenshot({
    path: info.outputPath("held-balance-released.png"),
    fullPage: true,
  });
  await page
    .getByLabel("Correction reason")
    .fill("Confirmed paid elsewhere after release");
  await page
    .getByRole("button", { name: "Reverse this opening balance", exact: true })
    .click();
  await expect(page.getByText("Reversed", { exact: true })).toBeVisible();
  await verifyTotals(page, workspaceId, "0");
});

/** Waits for the totals: the button changes label before the write lands. */
async function verifyTotals(page: Page, workspaceId: string, due: string) {
  await expect
    .poll(async () => {
      const response = await page.request.get(
        `/v1/workspaces/${workspaceId}/commissions/totals`,
      );
      return response.ok() ? response.json() : response.status();
    })
    .toMatchObject({ totals: [{ currency: "USD", due, held: "0" }] });
}
async function importHeldBalance(page: Page, workspaceId: string) {
  const program = await page.request.post(
    `/v1/workspaces/${workspaceId}/programs`,
    {
      data: {
        name: "Imported pending rewards",
        slug: `pending-${Date.now()}`,
        websiteUrl: "https://merchant.example",
        commission: {
          reward: { type: "percentage", basisPoints: 2000 },
          duration: { type: "lifetime" },
        },
      },
    },
  );
  expect(program.ok()).toBe(true);
  const { id: programId } = await program.json();
  const data = {
    source: "rewardful",
    sourceAccount: "held-source",
    programId,
    livemode: false,
    cutoverAt: "2026-01-01T00:00:00Z",
    promoters: [
      {
        id: "partner1",
        email: uniqueEmail("held-partner"),
        name: "Original Partner",
        status: "approved",
        codes: ["held-partner"],
        links: [],
      },
    ],
    customers: [],
    balances: [
      {
        id: "held1",
        promoterId: "partner1",
        amount: "100",
        currency: "USD",
        held: true,
      },
    ],
  };
  const endpoint = `/v1/workspaces/${workspaceId}/migrations`;
  const preview = await page.request.post(endpoint, {
    data: { data, preview: true },
  });
  expect(preview.ok()).toBe(true);
  const { fingerprint } = await preview.json();
  const committed = await page.request.post(endpoint, {
    data: { data, preview: false, fingerprint },
  });
  expect(committed.ok()).toBe(true);
}
