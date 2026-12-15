import { describe, expect, it } from "vitest";
import { browser } from "./fake-browser.ts";

const CLICK = "0192f3b4-5c6d-7e8f-9a0b-1c2d3e4f5a6b";

/** A browser that kept one old platform's cookie, as that platform wrote it. */
function jarWith(name: string, value: string) {
  return new Map([[name, { value, domain: "example.com" }]]);
}

const rewardful = (token: string) =>
  encodeURIComponent(
    JSON.stringify({
      id: "6c2ab4f1-2d1f-4a8e-9d55-2f0f3f6b7a10",
      affiliate: { id: "aff_1", token },
      campaign: { id: "cmp_1" },
    }),
  );
const tolt = (partnerId: string) =>
  encodeURIComponent(
    JSON.stringify({ click_id: "clk_1", partner_id: partnerId }),
  );

/** Records every click request; knows only the code "jane". */
function api() {
  const clicks: unknown[] = [];
  const fetch = (url: string, init: RequestInit) => {
    if (!url.endsWith("/click"))
      return Promise.resolve(new Response(null, { status: 204 }));
    const body = JSON.parse(String(init.body)) as { code: string };
    clicks.push(body.code);
    return Promise.resolve(
      Response.json(
        body.code === "jane"
          ? { clickId: CLICK, expiresAt: "2026-12-31T00:00:00Z" }
          : { clickId: null, expiresAt: null },
      ),
    );
  };
  return { fetch, clicks };
}

const settled = (page: ReturnType<typeof browser>) =>
  new Promise<void>((resolve) => page.tracker.ready(() => resolve()));

describe("a visitor who clicked an old platform's link before the switch", () => {
  it.each([
    ["FirstPromoter", "_fprom_ref", "jane"],
    ["Tolt", "tolt_data", tolt("jane")],
    ["Rewardful", "rewardful.referral", rewardful("jane")],
  ])("credits the affiliate in %s's cookie", async (_, name, value) => {
    const server = api();
    const page = browser("https://example.com/pricing", {
      dataKey: "ws_123",
      fetch: server.fetch,
      jar: jarWith(name, value),
    });
    await settled(page);
    expect(server.clicks).toEqual(["jane"]);
    expect(page.tracker.referral()).toBe(CLICK);
  });

  it("prefers the code in the page's link", async () => {
    const server = api();
    const page = browser("https://example.com/?via=jane", {
      dataKey: "ws_123",
      fetch: server.fetch,
      jar: jarWith("_fprom_ref", "sam"),
    });
    await settled(page);
    expect(server.clicks).toEqual(["jane"]);
  });

  it("leaves a referral we already hold alone", async () => {
    const server = api();
    const jar = jarWith("_fprom_ref", "sam");
    jar.set("dop_ref", { value: CLICK, domain: "example.com" });
    const page = browser("https://example.com/", {
      dataKey: "ws_123",
      fetch: server.fetch,
      jar,
    });
    await settled(page);
    expect(server.clicks).toEqual([]);
    expect(page.tracker.referral()).toBe(CLICK);
  });

  it("asks about an unknown code once per browser", async () => {
    const server = api();
    const jar = jarWith("_fprom_ref", "nobody");
    const storage = new Map<string, string>();
    for (const path of ["/", "/pricing"]) {
      const page = browser(`https://example.com${path}`, {
        dataKey: "ws_123",
        fetch: server.fetch,
        jar,
        storage,
      });
      await settled(page);
      expect(page.tracker.referral()).toBeNull();
    }
    expect(server.clicks).toEqual(["nobody"]);
  });

  it.each([
    ["a cookie that isn't JSON", "tolt_data", "not-json"],
    ["JSON without the code", "rewardful.referral", encodeURIComponent("{}")],
    ["a code that isn't a plain identifier", "_fprom_ref", "%3Cscript%3E"],
  ])("ignores %s", async (_, name, value) => {
    const server = api();
    const page = browser("https://example.com/", {
      dataKey: "ws_123",
      fetch: server.fetch,
      jar: jarWith(name, value),
    });
    await settled(page);
    expect(server.clicks).toEqual([]);
  });
});
