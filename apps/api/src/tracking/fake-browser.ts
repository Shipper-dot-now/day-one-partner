// A fake browser that runs the shipped tracker.js, for tracker.test.ts.
import { readFileSync } from "node:fs";

const SOURCE = readFileSync(new URL("./tracker.js", import.meta.url), "utf8");

/** Domains a browser refuses to set cookies on (a public-suffix stand-in). */
const PUBLIC_SUFFIXES = new Set(["com", "co.uk", "uk"]);

type Jar = Map<string, { value: string; domain: string }>;
type Tracker = {
  referral: () => string | null;
  decorate: () => void;
  ready: (callback: (referral: string | null) => void) => void;
  signup: (email: unknown) => Promise<boolean>;
  offer: () => Promise<{ program: string; coupon: string | null } | null>;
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
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
  closest(selector: string) {
    return selector === "a[href]" && this.href ? this : null;
  }
}

function localStorageFor(storage: Map<string, string>) {
  return {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, value),
    removeItem: (key: string) => void storage.delete(key),
  };
}

type BrowserOptions = {
  jar?: Jar;
  storage?: Map<string, string>;
  links?: string[];
  stripeElements?: number;
  /** Paddle's no-code buttons, with any data-custom-data they start with. */
  paddleButtons?: (string | null)[];
  dataKey?: string;
  dataReferralParam?: string;
  loading?: boolean;
  /** Answers the click request; absent means the page can't reach us. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
};

/**
 * Just enough browser to run the shipped script: a cookie jar that honours
 * domain rules and public suffixes, localStorage, links, Stripe's checkout
 * elements, the script tag, and page lifecycle events.
 */
export function browser(url: string, options: BrowserOptions = {}) {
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
  const paddleButtons = (options.paddleButtons ?? []).map((data) => {
    const button = new FakeElement();
    if (data !== null) button.setAttribute("data-custom-data", data);
    return button;
  });
  const scriptTag = new FakeElement();
  scriptTag.src = "https://dash.example/t.js";
  if (dataKey) scriptTag.setAttribute("data-key", dataKey);
  if (options.dataReferralParam)
    scriptTag.setAttribute("data-referral-param", options.dataReferralParam);
  const domListeners: (() => void)[] = [];
  const clickListeners: ((event: { target: FakeElement }) => void)[] = [];
  const events: CustomEvent[] = [];
  const network = new EventTarget();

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
    querySelectorAll: (selector: string) => {
      if (selector === "a[href]") return anchors;
      if (selector === ".paddle_button") return paddleButtons;
      return elements;
    },
    addEventListener: (
      type: string,
      listener: (event: { target: FakeElement }) => void,
    ) => {
      if (type === "click") clickListeners.push(listener);
      else domListeners.push(() => listener({ target: scriptTag }));
    },
  };
  const window: Record<string, unknown> = {
    location,
    localStorage: localStorageFor(storage),
    addEventListener: network.addEventListener.bind(network),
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
    paddleButtons,
    events,
    reconnect: () => network.dispatchEvent(new Event("online")),
    dispatch: (event: Event) => network.dispatchEvent(event),
    finishLoading: () => {
      for (const listener of domListeners) listener();
    },
    /** Clicks an anchor, returning where the browser would go. */
    click: (anchor: FakeElement) => {
      for (const listener of clickListeners) listener({ target: anchor });
      return anchor.href;
    },
    /** Lets the script's pending click request and start-up finish. */
    settle: () => new Promise((resolve) => setTimeout(resolve, 0)),
  };
}
