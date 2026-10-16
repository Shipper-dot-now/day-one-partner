// Day One Partner tracking script, served verbatim from GET /t.js. Companies
// add it to every page of their marketing site and app:
//   <script src="https://<api>/t.js" data-key="<workspace id>" defer></script>
//
// When a visitor lands from an affiliate link (?ref=jane or ?via=jane) it
// remembers the code for 60 days in a first-party cookie on the site's
// registrable domain (so app.example.com sees what example.com stored), with
// localStorage as a fallback. The referral then reaches Stripe one of two ways:
// - automatically, on Stripe Payment Links, Pricing Tables and Buy Buttons
//   (as client_reference_id), the way Rewardful, Tolt and Dub do it;
// - by the company passing window.DayOnePartner.referral() as
//   client_reference_id (or metadata.dop_referral) when creating a Checkout
//   Session or subscription.
//
// Kept dependency-free and small; tracker.test.ts runs this exact file.
(() => {
  const STORAGE_KEY = "dop_ref";
  const PARAMS = ["ref", "via"];
  const LIFETIME_MS = 60 * 24 * 60 * 60 * 1000;
  // Also satisfies Stripe's client_reference_id rules (≤200 chars, [\w-]).
  const VALID_CODE = /^[A-Za-z0-9_-]{1,64}$/;
  const PAYMENT_LINK = /^https:\/\/buy\.stripe\.com\//;

  const workspaceKey = document.currentScript?.getAttribute("data-key") ?? null;

  function readParam() {
    const query = new URLSearchParams(window.location.search);
    for (const name of PARAMS) {
      const value = query.get(name);
      if (value && VALID_CODE.test(value)) return value;
    }
    return null;
  }

  function readCookie() {
    const match = document.cookie.match(/(?:^|; )dop_ref=([^;]*)/);
    return match ? decodeURIComponent(match[1]) : null;
  }

  function writeCookie(value) {
    const attributes = [
      `expires=${new Date(Date.now() + LIFETIME_MS).toUTCString()}`,
      "path=/",
      "SameSite=Lax",
      window.location.protocol === "https:" ? "Secure" : "",
    ].filter(Boolean);
    const cookie = `${STORAGE_KEY}=${encodeURIComponent(value)}`;

    // Try the widest domain first; browsers refuse public suffixes like
    // co.uk, so the first one that sticks is the registrable domain.
    const labels = window.location.hostname.split(".");
    for (let i = labels.length - 2; i >= 0; i--) {
      const domain = labels.slice(i).join(".");
      // biome-ignore lint/suspicious/noDocumentCookie: a first-party cookie the site's own pages read back is this script's whole job, and the Cookie Store API isn't available in every browser.
      document.cookie = [cookie, `domain=${domain}`, ...attributes].join("; ");
      if (readCookie() === value) return;
    }
    // biome-ignore lint/suspicious/noDocumentCookie: see above.
    document.cookie = [cookie, ...attributes].join("; ");
  }

  function remember(value) {
    writeCookie(value);
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ value, expiresAt: Date.now() + LIFETIME_MS }),
      );
    } catch {
      // Storage can be disabled; the cookie still carries the code.
    }
  }

  function referral() {
    const fromCookie = readCookie();
    if (fromCookie) return fromCookie;
    try {
      const stored = JSON.parse(
        window.localStorage.getItem(STORAGE_KEY) || "null",
      );
      if (stored && stored.expiresAt > Date.now()) return stored.value;
    } catch {
      // Corrupt or unavailable storage counts as no referral.
    }
    return null;
  }

  /**
   * Adds the referral to Stripe's no-code checkouts on the page. Never
   * overwrites a client_reference_id the site set itself. Call again after
   * rendering new Stripe elements in a single-page app.
   */
  function decorate() {
    const code = referral();
    if (!code) return;
    for (const link of document.querySelectorAll("a[href]")) {
      if (!PAYMENT_LINK.test(link.href)) continue;
      const url = new URL(link.href);
      if (url.searchParams.has("client_reference_id")) continue;
      url.searchParams.set("client_reference_id", code);
      link.href = url.toString();
    }
    for (const element of document.querySelectorAll(
      "stripe-pricing-table, stripe-buy-button",
    )) {
      if (!element.getAttribute("client-reference-id")) {
        element.setAttribute("client-reference-id", code);
      }
    }
  }

  const callbacks = [];
  let isReady = false;

  /** Runs `callback(referral)` once the referral is known. */
  function ready(callback) {
    if (isReady) callback(referral());
    else callbacks.push(callback);
  }

  // Last click wins: a newer affiliate link replaces an older code.
  const code = readParam();
  if (code) remember(code);

  window.DayOnePartner = { referral, decorate, ready, workspaceKey };

  function start() {
    decorate();
    isReady = true;
    for (const callback of callbacks.splice(0)) callback(referral());
    window.dispatchEvent(
      new CustomEvent("dayonepartner:ready", {
        detail: { referral: referral() },
      }),
    );
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
