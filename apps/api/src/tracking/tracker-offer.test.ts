import { describe, expect, it } from "vitest";
import { browser } from "./fake-browser.ts";

const CLICK = "0192f3b4-5c6d-7e8f-9a0b-1c2d3e4f5a6b";
const OFFER = { program: "acme-partners", coupon: "SAVE20" };

/** Answers the click with CLICK, the offer with `answer`. */
function api(answer: unknown = OFFER) {
  const requests: { url: string; body: unknown }[] = [];
  const fetch = (url: string, init: RequestInit) => {
    requests.push({ url, body: JSON.parse(String(init.body)) });
    if (url.endsWith("/click"))
      return Promise.resolve(
        Response.json({ clickId: CLICK, expiresAt: "2026-12-01T00:00:00Z" }),
      );
    if (url.endsWith("/offer")) return Promise.resolve(Response.json(answer));
    return Promise.resolve(new Response(null, { status: 204 }));
  };
  const asked = () => requests.filter((r) => r.url.endsWith("/offer"));
  return { fetch, asked };
}

const referred = (fetch: ReturnType<typeof api>["fetch"], loading = false) =>
  browser("https://example.com/?via=jane", {
    dataKey: "ws_123",
    fetch,
    loading,
  });

describe("a referred visitor's offer", () => {
  it("asks for the offer of the click the browser remembers", async () => {
    const server = api();
    expect(await referred(server.fetch).tracker.offer()).toEqual(OFFER);
    expect(server.asked()).toEqual([
      {
        url: "https://dash.example/v1/track/offer",
        body: { key: "ws_123", referral: CLICK },
      },
    ]);
  });

  it("asks once per page", async () => {
    const server = api();
    const page = referred(server.fetch);
    await page.tracker.offer();
    expect(await page.tracker.offer()).toEqual(OFFER);
    expect(server.asked()).toHaveLength(1);
  });

  it("waits for the click to be recorded first", async () => {
    const server = api();
    const page = referred(server.fetch, true);
    const answer = page.tracker.offer();
    expect(server.asked()).toEqual([]);
    page.finishLoading();
    expect(await answer).toEqual(OFFER);
  });

  it("is null for a visitor no affiliate referred, without asking", async () => {
    const server = api();
    const page = browser("https://example.com/", {
      dataKey: "ws_123",
      fetch: server.fetch,
    });
    expect(await page.tracker.offer()).toBeNull();
    expect(server.asked()).toEqual([]);
  });

  it("is null when we name no program", async () => {
    const page = referred(api({ program: null, coupon: null }).fetch);
    expect(await page.tracker.offer()).toBeNull();
  });

  it("has no coupon when the program gives none", async () => {
    const page = referred(
      api({ program: "acme-partners", coupon: null }).fetch,
    );
    expect(await page.tracker.offer()).toEqual({
      program: "acme-partners",
      coupon: null,
    });
  });

  it("resolves null instead of throwing when we can't be reached", async () => {
    const page = referred((url) =>
      url.endsWith("/click")
        ? Promise.resolve(
            Response.json({ clickId: CLICK, expiresAt: "2026-12-01" }),
          )
        : Promise.reject(new TypeError("offline")),
    );
    expect(await page.tracker.offer()).toBeNull();
  });
});
