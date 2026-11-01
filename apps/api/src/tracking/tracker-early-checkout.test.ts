import { describe, expect, it } from "vitest";
import { browser } from "./fake-browser.ts";

// A visitor can click Buy before their click is recorded (up to the
// tracker's timeout on a slow connection); the referral must still reach
// Stripe.
const CLICK = "0192f3b4-5c6d-7e8f-9a0b-1c2d3e4f5a6b";

describe("a checkout started while the click is being recorded", () => {
  /** A click request that stays in flight until the test answers it. */
  const inFlight = () => {
    let reply: (body: object) => void = () => {};
    const fetch = () =>
      new Promise<Response>((resolve) => {
        reply = (body) => resolve(Response.json(body));
      });
    return { fetch, answer: (body: object) => reply(body) };
  };

  it("lets a Buy click made before the click is recorded carry the code, then the click id", async () => {
    const api = inFlight();
    const page = browser("https://example.com/?via=jane", {
      dataKey: "ws_123",
      fetch: api.fetch,
      links: ["https://buy.stripe.com/abc"],
    });
    await page.settle();
    const [link] = page.anchors;
    if (!link) throw new Error("no link");
    expect(page.click(link)).toBe(
      "https://buy.stripe.com/abc?client_reference_id=jane",
    );

    api.answer({ clickId: CLICK, expiresAt: "2026-12-01T00:00:00Z" });
    await page.settle();
    await page.settle();
    expect(page.click(link)).toBe(
      `https://buy.stripe.com/abc?client_reference_id=${CLICK}`,
    );
  });

  it("decorates a Payment Link clicked before the page finishes loading", () => {
    const page = browser("https://example.com/?via=jane", {
      dataKey: "ws_123",
      fetch: inFlight().fetch,
      loading: true,
      links: ["https://buy.stripe.com/abc"],
    });
    const [link] = page.anchors;
    if (!link) throw new Error("no link");
    expect(page.click(link)).toBe(
      "https://buy.stripe.com/abc?client_reference_id=jane",
    );
  });

  it("keeps the remembered referral on links while a newer click is recorded", async () => {
    const first = browser("https://example.com/?via=jane");
    const api = inFlight();
    const page = browser("https://example.com/?via=sam", {
      dataKey: "ws_123",
      fetch: api.fetch,
      jar: first.jar,
      storage: first.storage,
      links: ["https://buy.stripe.com/abc"],
    });
    await page.settle();
    expect(page.anchors[0]?.href).toBe(
      "https://buy.stripe.com/abc?client_reference_id=jane",
    );
  });

  it("remembers the code for later pages if the visitor moves on first", async () => {
    const landing = browser("https://example.com/?via=jane", {
      dataKey: "ws_123",
      fetch: inFlight().fetch,
    });
    await landing.settle();
    const pricing = browser("https://example.com/pricing", {
      jar: landing.jar,
      storage: landing.storage,
    });
    expect(pricing.tracker.referral()).toBe("jane");
  });

  it("forgets an unrecognised code once we answer", async () => {
    const api = inFlight();
    const page = browser("https://example.com/?via=nobody", {
      dataKey: "ws_123",
      fetch: api.fetch,
    });
    await page.settle();
    expect(page.tracker.referral()).toBe("nobody");

    api.answer({ clickId: null, expiresAt: null });
    await page.settle();
    await page.settle();
    expect(page.tracker.referral()).toBeNull();
    expect(page.storage.has("dop_ref")).toBe(false);
  });

  it("takes an unrecognised code back off the links", async () => {
    const api = inFlight();
    const page = browser("https://example.com/?via=nobody", {
      dataKey: "ws_123",
      fetch: api.fetch,
      links: ["https://buy.stripe.com/abc"],
      stripeElements: 1,
    });
    await page.settle();
    expect(page.anchors[0]?.href).toContain("client_reference_id=nobody");

    api.answer({ clickId: null, expiresAt: null });
    await page.settle();
    await page.settle();
    expect(page.anchors[0]?.href).toBe("https://buy.stripe.com/abc");
    expect(page.elements[0]?.getAttribute("client-reference-id")).toBeNull();
  });
});
