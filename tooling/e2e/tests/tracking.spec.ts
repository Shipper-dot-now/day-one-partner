import { createServer, type Server } from "node:http";
import { expect, test } from "@playwright/test";
import { signUp, signUpWithWorkspace, uniqueEmail } from "./helpers.ts";

const DASHBOARD = "http://localhost:3200";

/**
 * A company's website: a real local server on another port, so the script
 * runs cross-site as it does in production. (Chrome won't let a mocked
 * "internet" page load a script from localhost.)
 */
async function companySite(workspaceId: string): Promise<{
  url: string;
  close: () => Promise<void>;
}> {
  const html = `<!doctype html><html><head>
    <script src="${DASHBOARD}/t.js" data-key="${workspaceId}" defer></script>
    </head><body><a id="buy" href="https://buy.stripe.com/test_abc">Buy</a></body></html>`;
  const server: Server = createServer((_, res) => {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(html);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

test("a visit through an affiliate link is recorded and handed to Stripe", async ({
  page,
  browser,
}) => {
  // A company with an auto-approve program and one affiliate, "ada-lovelace".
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
  const affiliateContext = await browser.newContext();
  const affiliate = await affiliateContext.newPage();
  await signUp(affiliate, { name: "Ada Lovelace", email: uniqueEmail("ada") });
  await affiliate.waitForURL(/onboarding/);
  const applied = await affiliate.request.post(
    `/v1/programs/${slug}/applications`,
    {
      data: {},
    },
  );
  expect(applied.ok()).toBe(true);
  await affiliateContext.close();

  // The company's own site, with our script and a Stripe Payment Link.
  const site = await companySite(workspaceId);
  for (const parameter of ["via", "ref", "fpr", "deal"]) {
    const visitorContext = await browser.newContext();
    const visitor = await visitorContext.newPage();
    await visitor.goto(`${site.url}/pricing?${parameter}=ada-lovelace`);

    const buy = visitor.locator("#buy");
    await expect(buy).toHaveAttribute(
      "href",
      /^https:\/\/buy\.stripe\.com\/test_abc\?client_reference_id=[0-9a-f-]{36}$/,
    );
    const clickId = await visitor.evaluate(() =>
      (
        window as unknown as { DayOnePartner: { referral(): string } }
      ).DayOnePartner.referral(),
    );
    expect((await buy.getAttribute("href"))?.endsWith(clickId)).toBe(true);
    await visitorContext.close();
  }
  await site.close();
});

test("an unknown code isn't handed to Stripe", async ({ page, browser }) => {
  const workspaceId = await signUpWithWorkspace(page, {
    email: uniqueEmail("owner"),
    company: "Quiet Co",
  });
  const site = await companySite(workspaceId);
  const context = await browser.newContext();
  const visitor = await context.newPage();
  await visitor.goto(`${site.url}/?via=nobody`);
  // Resolves once the script has finished with the click and the page.
  await visitor.waitForFunction(() => "DayOnePartner" in window);
  await visitor.evaluate(
    () =>
      new Promise((resolve) =>
        (
          window as unknown as {
            DayOnePartner: { ready: (callback: () => void) => void };
          }
        ).DayOnePartner.ready(() => resolve(null)),
      ),
  );
  await expect(visitor.locator("#buy")).toHaveAttribute(
    "href",
    "https://buy.stripe.com/test_abc",
  );
  await context.close();
  await site.close();
});
