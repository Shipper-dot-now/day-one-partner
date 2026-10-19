import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const SOURCE = readFileSync(new URL("./tracker.js", import.meta.url), "utf8");

/** Domains a browser refuses to set cookies on (a public-suffix stand-in). */
const PUBLIC_SUFFIXES = new Set(["com", "co.uk", "uk"]);

type Jar = Map<string, { value: string; domain: string }>;
type Tracker = {
  referral: () => string | null;
  decorate: () => void;
  ready: (callback: (referral: string | null) => void) => void;
  workspaceKey: string | null;
};

class FakeElement {
  readonly attributes = new Map<string, string>();
  href: string;
  src = "";
  constructor(href = "") {
    this.href = href;
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
}

type BrowserOptions = {
  jar?: Jar;
  storage?: Map<string, string>;
  links?: string[];
  stripeElements?: number;
  dataKey?: string;
  loading?: boolean;
  /** Answers the click request; absent means the page can't reach us. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
};

/**
 * Just enough browser to run the shipped script: a cookie jar that honours
 * domain rules and public suffixes, localStorage, links, Stripe's checkout
 * elements, the script tag, and page lifecycle events.
 */
function browser(url: string, options: BrowserOptions = {}) {
  const {
    jar = new Map(),
    storage = new Map<string, string>(),
    links = [],
    stripeElements = 0,
    dataKey,
    loading = false,
  } = options;
  const location = new URL(url);
  const anchors = links.map((href) => new FakeElement(href));
  const elements = Array.from(
    { length: stripeElements },
    () => new FakeElement(),
  );
  const scriptTag = new FakeElement();
  scriptTag.src = "https://dash.example/t.js";
  if (dataKey) scriptTag.setAttribute("data-key", dataKey);
  const domListeners: (() => void)[] = [];
  const events: CustomEvent[] = [];

  const visible = (domain: string) =>
    location.hostname === domain || location.hostname.endsWith(`.${domain}`);
  const document = {
    currentScript: scriptTag,
    readyState: loading ? "loading" : "complete",
    get cookie() {
      return [...jar.entries()]
        .filter(([, c]) => visible(c.domain))
        .map(([name, c]) => `${name}=${c.value}`)
        .join("; ");
    },
    set cookie(raw: string) {
      const [pair = "", ...attributes] = raw.split("; ");
      const [name = "", value = ""] = pair.split("=");
      const domain =
        attributes.find((a) => a.startsWith("domain="))?.slice(7) ??
        location.hostname;
      if (!PUBLIC_SUFFIXES.has(domain) && visible(domain)) {
        jar.set(name, { value, domain });
      }
    },
    querySelectorAll: (selector: string) =>
      selector === "a[href]" ? anchors : elements,
    addEventListener: (_type: string, listener: () => void) => {
      domListeners.push(listener);
    },
  };
  const window: Record<string, unknown> = {
    location,
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
    },
    dispatchEvent: (event: CustomEvent) => void events.push(event),
  };

  // fetch is passed in so the script can never reach the real network.
  new Function("window", "document", "fetch", SOURCE)(
    window,
    document,
    options.fetch,
  );
  return {
    tracker: window.DayOnePartner as Tracker,
    jar,
    storage,
    anchors,
    elements,
    events,
    finishLoading: () => {
      for (const listener of domListeners) listener();
    },
    /** Lets the script's pending click request and start-up finish. */
    settle: () => new Promise((resolve) => setTimeout(resolve, 0)),
  };
}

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

    expect(api.requests).toEqual([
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

  it("tells us which click the browser already remembers", () => {
    const first = browser("https://example.com/?via=jane", {
      dataKey: "ws_123",
    });
    const api = answering({
      clickId: CLICK,
      expiresAt: "2026-12-01T00:00:00Z",
    });
    browser("https://example.com/?via=sam", {
      dataKey: "ws_123",
      fetch: api.fetch,
      jar: first.jar,
      storage: first.storage,
    });
    expect(api.requests[0]?.body).toMatchObject({
      code: "sam",
      current: "jane",
    });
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

  it("falls back to the code when we can't be reached", async () => {
    const page = browser("https://example.com/?via=jane", {
      dataKey: "ws_123",
      fetch: () => Promise.reject(new TypeError("offline")),
    });
    await page.settle();
    expect(page.tracker.referral()).toBe("jane");
  });
});
