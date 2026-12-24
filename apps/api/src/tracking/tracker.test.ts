import { readFileSync } from "node:fs";
import { TRACKING_PARAMETERS } from "@dop/core";
import { describe, expect, it } from "vitest";
import { browser } from "./fake-browser.ts";

describe("capturing the referral", () => {
  it("remembers the affiliate code from ?ref= or ?via=", () => {
    expect(
      browser("https://example.com/pricing?ref=jane").tracker.referral(),
    ).toBe("jane");
    expect(browser("https://example.com/?via=sam_42").tracker.referral()).toBe(
      "sam_42",
    );
  });

  it("ignores codes that aren't plain identifiers", () => {
    expect(
      browser("https://example.com/?ref=%3Cscript%3E").tracker.referral(),
    ).toBeNull();
  });
  it.each(TRACKING_PARAMETERS.filter((parameter) => parameter !== "via"))(
    "remembers the old platforms' %s parameter",
    (parameter) => {
      expect(
        browser(`https://example.com/?${parameter}=ada_42`).tracker.referral(),
      ).toBe("ada_42");
    },
  );
  it.each([
    "https://example.com/?via=ada&deal=sam",
    "https://example.com/?via=ada&via=ada",
    "https://example.com/?via=&deal=ada",
  ])(
    "ignores conflicting, empty or duplicated referral params in %s",
    (url) => {
      expect(browser(url).tracker.referral()).toBeNull();
    },
  );
  it("uses the configured campaign parameter when another source key conflicts", () => {
    expect(
      browser("https://example.com/?ref=old&deal=ada", {
        dataReferralParam: "deal",
      }).tracker.referral(),
    ).toBe("ada");
  });
  it("uses the configured campaign parameter when a legacy URL has a different ref value", () => {
    const page = browser(
      "https://example.com/?ref=unrelated&deal=actual-partner",
      {
        dataReferralParam: "deal",
      },
    );
    expect(page.tracker.referral()).toBe("actual-partner");
    // Without the configured parameter, any old format still counts.
    expect(
      browser("https://example.com/?ref=other-partner", {
        dataReferralParam: "deal",
      }).tracker.referral(),
    ).toBe("other-partner");
    expect(
      browser("https://example.com/?via=new-partner", {
        dataReferralParam: "deal",
      }).tracker.referral(),
    ).toBe("new-partner");
  });

  it("stores the code on the registrable domain so subdomains see it", () => {
    const landing = browser("https://www.example.co.uk/?ref=jane");
    expect(landing.jar.get("dop_ref")?.domain).toBe("example.co.uk");

    const checkout = browser("https://app.example.co.uk/checkout", {
      jar: landing.jar,
    });
    expect(checkout.tracker.referral()).toBe("jane");
  });

  it("lets a newer affiliate link replace an older code", () => {
    const first = browser("https://example.com/?ref=jane");
    const second = browser("https://example.com/?ref=sam", {
      jar: first.jar,
      storage: first.storage,
    });
    expect(second.tracker.referral()).toBe("sam");
  });

  it("falls back to localStorage when cookies are blocked", () => {
    const storage = new Map<string, string>();
    browser("https://localhost/?ref=jane", { storage });
    expect(browser("https://localhost/", { storage }).tracker.referral()).toBe(
      "jane",
    );
  });

  it("forgets an expired code", () => {
    const storage = new Map([
      ["dop_ref", JSON.stringify({ value: "jane", expiresAt: Date.now() - 1 })],
    ]);
    expect(
      browser("https://localhost/", { storage }).tracker.referral(),
    ).toBeNull();
  });

  it("exposes the workspace key from the script tag", () => {
    expect(
      browser("https://example.com/", { dataKey: "ws_123" }).tracker
        .workspaceKey,
    ).toBe("ws_123");
  });
});

describe("Stripe no-code checkouts", () => {
  it("adds the referral to Payment Links and leaves other links alone", async () => {
    const page = browser("https://example.com/?ref=jane", {
      links: ["https://buy.stripe.com/test_abc", "https://example.com/docs"],
    });
    await page.settle();
    expect(page.anchors.map((a) => a.href)).toEqual([
      "https://buy.stripe.com/test_abc?client_reference_id=jane",
      "https://example.com/docs",
    ]);
  });

  it("never overwrites a client_reference_id the site set", async () => {
    const page = browser("https://example.com/?ref=jane", {
      links: ["https://buy.stripe.com/abc?client_reference_id=user_9"],
    });
    await page.settle();
    expect(page.anchors[0]?.href).toBe(
      "https://buy.stripe.com/abc?client_reference_id=user_9",
    );
  });

  it("sets client-reference-id on Pricing Tables and Buy Buttons", async () => {
    const page = browser("https://example.com/?ref=jane", {
      stripeElements: 2,
    });
    await page.settle();
    expect(
      page.elements.map((e) => e.getAttribute("client-reference-id")),
    ).toEqual(["jane", "jane"]);
  });

  it("touches nothing without a referral", () => {
    const page = browser("https://example.com/", {
      links: ["https://buy.stripe.com/abc"],
      stripeElements: 1,
    });
    expect(page.anchors[0]?.href).toBe("https://buy.stripe.com/abc");
    expect(page.elements[0]?.getAttribute("client-reference-id")).toBeNull();
  });
});

describe("Polar and Paddle no-code checkouts", () => {
  it("adds the referral to Polar checkout links as reference_id", async () => {
    const page = browser("https://example.com/?ref=jane", {
      links: [
        "https://buy.polar.sh/polar_cl_abc",
        "https://sandbox-api.polar.sh/v1/checkout-links/polar_cl_def/redirect",
        "https://polar.sh/acme",
        "https://buy.polar.sh/polar_cl_ghi?reference_id=order_7",
      ],
    });
    await page.settle();
    expect(page.anchors.map((a) => a.href)).toEqual([
      "https://buy.polar.sh/polar_cl_abc?reference_id=jane",
      "https://sandbox-api.polar.sh/v1/checkout-links/polar_cl_def/redirect?reference_id=jane",
      "https://polar.sh/acme",
      "https://buy.polar.sh/polar_cl_ghi?reference_id=order_7",
    ]);
  });

  it("sets Paddle buttons' custom data, never replacing the site's own", async () => {
    const page = browser("https://example.com/?ref=jane", {
      paddleButtons: [null, '{"plan":"pro"}'],
    });
    await page.settle();
    expect(
      page.paddleButtons.map((b) => b.getAttribute("data-custom-data")),
    ).toEqual(['{"dop_referral":"jane"}', '{"plan":"pro"}']);
  });

  it("leaves Paddle buttons alone without a referral", () => {
    const page = browser("https://example.com/", { paddleButtons: [null] });
    expect(page.paddleButtons[0]?.getAttribute("data-custom-data")).toBeNull();
  });
});

describe("ready signal", () => {
  it("waits for the page to load, then decorates, calls back and emits an event", async () => {
    const page = browser("https://example.com/?ref=jane", {
      loading: true,
      links: ["https://buy.stripe.com/abc"],
    });
    const seen: (string | null)[] = [];
    page.tracker.ready((referral) => seen.push(referral));
    expect(seen).toEqual([]);

    page.finishLoading();
    await page.settle();

    expect(seen).toEqual(["jane"]);
    expect(page.anchors[0]?.href).toContain("client_reference_id=jane");
    expect(page.events.map((e) => [e.type, e.detail])).toEqual([
      ["dayonepartner:ready", { referral: "jane" }],
    ]);
  });

  it("calls back immediately once ready", async () => {
    const page = browser("https://example.com/?ref=jane");
    await page.settle();
    let seen: string | null = null;
    page.tracker.ready((referral) => {
      seen = referral;
    });
    expect(seen).toBe("jane");
  });
});

describe("recording the click", () => {
  const CLICK = "0192f3b4-5c6d-7e8f-9a0b-1c2d3e4f5a6b";
  const answering = (body: object) => {
    const requests: { url: string; body: unknown }[] = [];
    const fetch = (url: string, init: RequestInit) => {
      requests.push({ url, body: JSON.parse(String(init.body)) });
      return Promise.resolve(Response.json(body));
    };
    return { fetch, requests };
  };

  it("records the click with us and remembers the click id we choose", async () => {
    const expiresAt = "2026-12-01T00:00:00.000Z";
    const api = answering({ clickId: CLICK, expiresAt });
    const page = browser("https://example.com/pricing?via=jane", {
      dataKey: "ws_123",
      fetch: api.fetch,
      links: ["https://buy.stripe.com/abc"],
    });
    await page.settle();

    expect(api.requests.filter((r) => r.url.endsWith("/click"))).toEqual([
      {
        url: "https://dash.example/v1/track/click",
        body: {
          key: "ws_123",
          code: "jane",
          url: "https://example.com/pricing?via=jane",
          referrer: null,
          current: null,
        },
      },
    ]);
    expect(page.tracker.referral()).toBe(CLICK);
    expect(JSON.parse(page.storage.get("dop_ref") ?? "{}")).toEqual({
      value: CLICK,
      expiresAt: Date.parse(expiresAt),
    });
    expect(page.anchors[0]?.href).toContain(`client_reference_id=${CLICK}`);
  });

  it("resolves a saved code before sending the remembered click id", async () => {
    const dataKey = "ws_123";
    const first = browser("https://example.com/?via=jane", { dataKey });
    const api = answering({ clickId: CLICK, expiresAt: "2026-12-01" });
    const page = browser("https://example.com/?via=sam", {
      dataKey: "ws_123",
      fetch: api.fetch,
      jar: first.jar,
      storage: first.storage,
    });
    await page.settle();
    expect(api.requests.slice(0, 2).map((r) => r.body)).toMatchObject([
      { code: "jane", current: null },
      { code: "sam", current: CLICK },
    ]);
  });

  it("remembers nothing for a code we don't recognise", async () => {
    const api = answering({ clickId: null, expiresAt: null });
    const page = browser("https://example.com/?via=nobody", {
      dataKey: "ws_123",
      fetch: api.fetch,
    });
    await page.settle();
    expect(page.tracker.referral()).toBeNull();
  });

  it("reports that it's live on the site, at most twice a day", async () => {
    const api = answering({});
    const first = browser("https://example.com/", {
      dataKey: "ws_123",
      fetch: api.fetch,
    });
    await first.settle();
    const again = browser("https://example.com/docs", {
      dataKey: "ws_123",
      fetch: api.fetch,
      storage: first.storage,
    });
    await again.settle();
    expect(api.requests).toEqual([
      { url: "https://dash.example/v1/track/seen", body: { key: "ws_123" } },
    ]);
  });

  it("reports nothing without a workspace key", async () => {
    const api = answering({});
    await browser("https://example.com/", { fetch: api.fetch }).settle();
    expect(api.requests).toEqual([]);
  });

  it("falls back to the code when we can't be reached", async () => {
    const page = browser("https://example.com/?via=jane", {
      dataKey: "ws_123",
      fetch: () => Promise.reject(new TypeError("offline")),
    });
    await page.settle();
    expect(page.tracker.referral()).toBe("jane");
  });
});

it("reads the link parameters imports rely on", () => {
  const source = readFileSync(new URL("./tracker.js", import.meta.url), "utf8");
  const params = source.match(/const PARAMS = (\[[^\]]*\]);/)?.[1];
  // Formatted over several lines, with a trailing comma JSON doesn't allow.
  const list = params?.replace(/,\s*\]$/, "]") ?? "null";
  expect(JSON.parse(list)).toEqual([...TRACKING_PARAMETERS]);
});
