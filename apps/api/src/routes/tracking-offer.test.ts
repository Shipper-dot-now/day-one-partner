import { affiliates, clicks } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { companyWithAffiliate, PROXY_SECRET, track } from "../test/tracking.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ proxySecret: PROXY_SECRET });
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

const NOTHING = { program: null, coupon: null };

/** A company whose program gives `coupon`, and a click through its link. */
async function clicked(coupon: string | null = "SAVE20") {
  const slug = `acme-${crypto.randomUUID().slice(0, 8)}`;
  const { workspaceId } = await companyWithAffiliate(t, {
    slug,
    customerCouponId: coupon,
  });
  const res = await track(t, "/v1/track/click", {
    key: workspaceId,
    code: "ada-lovelace",
  });
  const { clickId } = (await res.json()) as { clickId: string };
  return { workspaceId, clickId, slug };
}

/** Asks the way a company's server does: no Origin. */
async function offer(body: Record<string, unknown>) {
  const res = await track(t, "/v1/track/offer", body, { origin: null });
  return { status: res.status, body: (await res.json()) as unknown };
}

describe("a referred visitor's offer", () => {
  it("is the clicked affiliate's program and its coupon", async () => {
    const { workspaceId, clickId, slug } = await clicked();
    expect(await offer({ key: workspaceId, referral: clickId })).toEqual({
      status: 200,
      body: { program: slug, coupon: "SAVE20" },
    });
  });

  it("is the same for the affiliate's code, in any case, from a page", async () => {
    const { workspaceId, slug } = await clicked();
    const res = await track(t, "/v1/track/offer", {
      key: workspaceId,
      referral: "Ada-Lovelace",
    });
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await res.json()).toEqual({ program: slug, coupon: "SAVE20" });
  });

  it("names the program without a coupon when it gives none", async () => {
    const { workspaceId, clickId, slug } = await clicked(null);
    expect((await offer({ key: workspaceId, referral: clickId })).body).toEqual(
      { program: slug, coupon: null },
    );
  });

  it.each([
    ["an unknown click", () => crypto.randomUUID()],
    ["an unknown code", () => "nobody"],
  ])("is nothing for %s", async (_, referral) => {
    const { workspaceId } = await clicked();
    expect(
      (await offer({ key: workspaceId, referral: referral() })).body,
    ).toEqual(NOTHING);
  });

  it("is nothing for another workspace's click", async () => {
    const { clickId } = await clicked();
    const { workspaceId: other } = await companyWithAffiliate(t, {
      customerCouponId: "OTHER",
    });
    expect((await offer({ key: other, referral: clickId })).body).toEqual(
      NOTHING,
    );
  });

  it("is nothing for a click past the program's cookie window", async () => {
    const { workspaceId, clickId } = await clicked();
    await t.deps.db
      .update(clicks)
      .set({ createdAt: new Date(Date.now() - 62 * 86_400_000) })
      .where(eq(clicks.id, clickId));
    expect((await offer({ key: workspaceId, referral: clickId })).body).toEqual(
      NOTHING,
    );
  });

  it("is nothing once the affiliate is no longer approved", async () => {
    const { workspaceId, clickId } = await clicked();
    await t.deps.db
      .update(affiliates)
      .set({ status: "rejected" })
      .where(eq(affiliates.workspaceId, workspaceId));
    expect((await offer({ key: workspaceId, referral: clickId })).body).toEqual(
      NOTHING,
    );
  });

  it("refuses a request without a referral", async () => {
    const { workspaceId } = await clicked();
    expect((await offer({ key: workspaceId })).status).toBe(400);
  });
});
