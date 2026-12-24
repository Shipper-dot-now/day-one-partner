import { money } from "@dop/core";
import { clicks, earlierWorkspaces, workspaceBilling } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { createTestApp } from "../test/harness.ts";
import { companyWithAffiliate, PROXY_SECRET, track } from "../test/tracking.ts";
import { browser } from "../tracking/fake-browser.ts";

it("keeps a pending referral through a billing pause and resolves it after payment", async () => {
  const t = await createTestApp({
    proxySecret: PROXY_SECRET,
    billing: {
      defaults: {
        priceId: "price_zero",
        plan: {
          model: "monthly_fee",
          freeUpTo: money(1_000_000n, "USD"),
          fee: money(4_900n, "USD"),
        },
        basis: "affiliate_revenue",
      },
      webhookSecret: "whsec_billing_test",
    },
  });
  try {
    await resetDatabase(t.databaseUrl);
    const { workspaceId } = await companyWithAffiliate(t);
    const { db } = t.deps;
    await db.insert(earlierWorkspaces).values({ workspaceId });
    await db.insert(workspaceBilling).values({
      workspaceId,
      livemode: false,
      stripeCustomerId: "cus_paused",
      stripeSubscriptionId: "sub_paused",
      subscriptionStatus: "past_due",
      problemSince: new Date(Date.now() - 15 * 86400000),
    });
    const start = Date.now();
    const page = browser("https://acme.example/?via=ada-lovelace", {
      links: ["https://buy.stripe.com/demo?utm_source=plans"],
      dataKey: workspaceId,
      fetch: async (url, init) =>
        track(t, new URL(url).pathname, JSON.parse(String(init.body))),
    });
    const ready = () => new Promise((resolve) => page.tracker.ready(resolve));
    const value = await ready();
    const link = page.anchors[0];
    if (!link) throw new Error("Missing Checkout link");
    const checkout = new URL(page.click(link));
    expect(checkout.searchParams.get("client_reference_id")).toBe(
      "ada-lovelace",
    );
    expect(checkout.searchParams.get("utm_source")).toBe("plans");
    expect(value).toBe("ada-lovelace");
    const saved = JSON.parse(page.storage.get("dop_ref") ?? "{}");
    expect(saved.visitedAt).toBeGreaterThanOrEqual(start);
    expect(saved.expiresAt).toBe(saved.visitedAt + 86400000);
    expect(await ready()).toBe("ada-lovelace");
    expect(JSON.parse(page.storage.get("dop_ref") ?? "{}")).toEqual(saved);
    expect(await db.select().from(clicks)).toEqual([]);
    await db
      .update(workspaceBilling)
      .set({ subscriptionStatus: "active" })
      .where(eq(workspaceBilling.workspaceId, workspaceId));
    const id = await ready();
    expect(id).toMatch(/^[a-f0-9-]{36}$/);
    expect(
      new URL(page.click(link)).searchParams.get("client_reference_id"),
    ).toBe(id);
    expect(await db.select().from(clicks)).toMatchObject([
      { id, visitedAt: new Date(saved.visitedAt) },
    ]);
  } finally {
    await t.close();
  }
});
