import { describe, expect, it } from "vitest";
import { browser } from "./fake-browser.ts";

const CLICK = "0192f3b4-5c6d-7e8f-9a0b-1c2d3e4f5a6b";

/** Answers the click with CLICK and records every request. */
function api() {
  const requests: { url: string; body: unknown }[] = [];
  const fetch = (url: string, init: RequestInit) => {
    requests.push({ url, body: JSON.parse(String(init.body)) });
    return Promise.resolve(
      url.endsWith("/click")
        ? Response.json({ clickId: CLICK, expiresAt: "2026-12-01T00:00:00Z" })
        : new Response(null, { status: 204 }),
    );
  };
  const signups = () => requests.filter((r) => r.url.endsWith("/signup"));
  return { fetch, signups };
}

describe("reporting a sign-up", () => {
  it("sends the email with the click the browser remembers", async () => {
    const server = api();
    const page = browser("https://example.com/?via=jane", {
      dataKey: "ws_123",
      fetch: server.fetch,
    });
    expect(await page.tracker.signup(" grace@example.com ")).toBe(true);
    expect(server.signups()).toEqual([
      {
        url: "https://dash.example/v1/track/signup",
        body: { key: "ws_123", email: "grace@example.com", referral: CLICK },
      },
    ]);
  });

  it("waits for the click to be recorded first", async () => {
    const server = api();
    const page = browser("https://example.com/?via=jane", {
      dataKey: "ws_123",
      fetch: server.fetch,
      loading: true,
    });
    const sent = page.tracker.signup("grace@example.com");
    expect(server.signups()).toEqual([]);
    page.finishLoading();
    expect(await sent).toBe(true);
    expect(server.signups()[0]?.body).toMatchObject({ referral: CLICK });
  });

  it("sends nothing for a visitor no affiliate referred", async () => {
    const server = api();
    const page = browser("https://example.com/", {
      dataKey: "ws_123",
      fetch: server.fetch,
    });
    expect(await page.tracker.signup("grace@example.com")).toBe(false);
    expect(server.signups()).toEqual([]);
  });

  it.each([undefined, "", "not-an-email"])(
    "sends nothing for %j",
    async (email) => {
      const server = api();
      const page = browser("https://example.com/?via=jane", {
        dataKey: "ws_123",
        fetch: server.fetch,
      });
      expect(await page.tracker.signup(email)).toBe(false);
      expect(server.signups()).toEqual([]);
    },
  );

  it("resolves false instead of throwing when we can't be reached", async () => {
    const page = browser("https://example.com/?via=jane", {
      dataKey: "ws_123",
      fetch: (url) =>
        url.endsWith("/click")
          ? Promise.resolve(
              Response.json({ clickId: CLICK, expiresAt: "2026-12-01" }),
            )
          : Promise.reject(new TypeError("offline")),
    });
    expect(await page.tracker.signup("grace@example.com")).toBe(false);
  });
});
