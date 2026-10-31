// Day One Partner tracking script, served verbatim from GET /t.js. Companies
// add it to every page of their marketing site and app:
//   <script src="https://<dashboard>/t.js" data-key="<workspace id>" defer></script>
//
// When a visitor lands from an affiliate link (?ref=jane or ?via=jane) it
// records the click with us and remembers the click id we return, for as long
// as the program says, in a first-party cookie on the site's registrable
// domain (so app.example.com sees what example.com stored), with localStorage
// as a fallback. If we can't be reached it remembers the code itself, which
// still credits the affiliate. The referral then reaches Stripe one of two ways:
// - automatically, on Stripe Payment Links, Pricing Tables and Buy Buttons
//   (as client_reference_id), the way Rewardful, Tolt and Dub do it;
// - by the company passing window.DayOnePartner.referral() as
//   client_reference_id (or metadata.dop_referral) when creating a Checkout
//   Session, customer or subscription.
// At sign-up, window.DayOnePartner.signup(email) lets a later payment under
// that email be credited even from another device (see docs/tracking.md).
// It also tells us, twice a day at most, that it's live on the site, which
// powers the dashboard's "Check my setup".
//
// Kept dependency-free and small; tracker.test.ts runs this exact file. It's
// a block, not a wrapper function: its consts (functions included) stay
// private to the script, which browsers load as a classic script.
{
  const STORAGE_KEY = "dop_ref";
  const PARAMS = ["fpr", "via", "fp_ref", "deal", "ref", "_from", "_by", "_go"];
  // Used only when the click can't be recorded; the program decides otherwise.
  const FALLBACK_LIFETIME_MS = 60 * 24 * 60 * 60 * 1000;
  const CLICK_TIMEOUT_MS = 3000;
  // Also satisfies Stripe's client_reference_id rules (≤200 chars, [\w-]).
  const VALID_CODE = /^[A-Za-z0-9_-]{1,64}$/;
  const PAYMENT_LINK = /^https:\/\/buy\.stripe\.com\//;
  const SEEN_KEY = "dop_seen";
  const SEEN_EVERY_MS = 12 * 60 * 60 * 1000;

  /** The affiliate code in the page's ?ref= or ?via=, if any. */
  const readParam = () => {
    const query = new URLSearchParams(window.location.search);
    const preferred = document.currentScript?.getAttribute(
      "data-referral-param",
    );
    if (preferred) {
      const name = query.has(preferred) ? preferred : "via";
      const values = query.getAll(name);
      const value = values[0];
      return values.length === 1 && value && VALID_CODE.test(value)
        ? value
        : null;
    }
    const present = PARAMS.filter((name) => query.has(name));
    const values = present.flatMap((name) => query.getAll(name));
    if (
      values.length !== present.length ||
      !values.length ||
      new Set(values).size !== 1
    )
      return null;
    const value = values[0];
    return value && VALID_CODE.test(value) ? value : null;
  };

  const readCookie = () => {
    const match = document.cookie.match(/(?:^|; )dop_ref=([^;]*)/);
    return match ? decodeURIComponent(match[1]) : null;
  };

  const writeCookie = (value, expiresAt) => {
    const attributes = [
      `expires=${new Date(expiresAt).toUTCString()}`,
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
  };

  /** The remembered click id (or code), or null. */
  const referral = () => {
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
  };

  const remember = (value, expiresAt) => {
    writeCookie(value, expiresAt);
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ value, expiresAt }),
      );
    } catch {
      // Storage can be disabled; the cookie still carries the referral.
    }
  };

  const script = document.currentScript;
  const workspaceKey = script?.getAttribute("data-key") ?? null;
  // Clicks go to wherever this script was loaded from.
  const apiOrigin = script?.src ? new URL(script.src).origin : null;

  /**
   * Records the click with us and remembers the click id we choose (the
   * program's first- or last-click rule decides). An unknown code remembers
   * nothing; no network, or no answer in time, falls back to the code.
   */
  const recordClick = async (code) => {
    const fallback = () => remember(code, Date.now() + FALLBACK_LIFETIME_MS);
    if (!workspaceKey || !apiOrigin || typeof fetch !== "function") {
      fallback();
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CLICK_TIMEOUT_MS);
    try {
      const response = await fetch(`${apiOrigin}/v1/track/click`, {
        method: "POST",
        // text/plain avoids a CORS preflight round trip.
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify({
          key: workspaceKey,
          code,
          url: window.location.href,
          referrer: document.referrer || null,
          current: referral(),
        }),
        signal: controller.signal,
      });
      const { clickId, expiresAt } = await response.json();
      if (clickId) remember(clickId, Date.parse(expiresAt));
    } catch {
      fallback();
    } finally {
      clearTimeout(timer);
    }
  };

  /**
   * Adds the referral to Stripe's no-code checkouts on the page. Never
   * overwrites a client_reference_id the site set itself. Call again after
   * rendering new Stripe elements in a single-page app.
   */
  const decorate = () => {
    const value = referral();
    if (!value) return;
    for (const link of document.querySelectorAll("a[href]")) {
      if (!PAYMENT_LINK.test(link.href)) continue;
      const url = new URL(link.href);
      if (url.searchParams.has("client_reference_id")) continue;
      url.searchParams.set("client_reference_id", value);
      link.href = url.toString();
    }
    for (const element of document.querySelectorAll(
      "stripe-pricing-table, stripe-buy-button",
    )) {
      if (!element.getAttribute("client-reference-id")) {
        element.setAttribute("client-reference-id", value);
      }
    }
  };

  /**
   * Tells us the script is live on this site, so "Check my setup" can
   * confirm it. At most once every SEEN_EVERY_MS per browser; best effort.
   */
  const reportSeen = () => {
    if (!workspaceKey || !apiOrigin || typeof fetch !== "function") return;
    try {
      const last = Number(window.localStorage.getItem(SEEN_KEY));
      if (last > Date.now() - SEEN_EVERY_MS) return;
      window.localStorage.setItem(SEEN_KEY, String(Date.now()));
    } catch {
      // Without storage we can't throttle, so say nothing.
      return;
    }
    fetch(`${apiOrigin}/v1/track/seen`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ key: workspaceKey }),
      keepalive: true,
    }).catch(() => {});
  };

  const waiting = [];
  let isReady = false;

  /** Runs `callback(referral)` once the referral is known. */
  const ready = (callback) => {
    if (isReady) callback(referral());
    else waiting.push(callback);
  };

  const sendSignup = (email, value) =>
    fetch(`${apiOrigin}/v1/track/signup`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ key: workspaceKey, email, referral: value }),
      keepalive: true,
    }).then(
      (response) => response.ok,
      () => false,
    );

  /**
   * Tells us the visitor just signed up with this email, so a later payment
   * under it credits their affiliate even from another device or browser.
   * Sends nothing for a visitor no affiliate referred. Resolves to whether
   * it was sent; never rejects, so a sign-up flow can call it and move on.
   */
  const signup = (email) =>
    new Promise((resolve) => {
      ready((value) => {
        const usable =
          value &&
          typeof email === "string" &&
          email.includes("@") &&
          workspaceKey &&
          apiOrigin &&
          typeof fetch === "function";
        resolve(usable ? sendSignup(email.trim(), value) : false);
      });
    });

  const pageLoaded =
    document.readyState === "loading"
      ? new Promise((resolve) =>
          document.addEventListener("DOMContentLoaded", resolve, {
            once: true,
          }),
        )
      : Promise.resolve();

  window.DayOnePartner = { referral, decorate, ready, signup, workspaceKey };

  const landingCode = readParam();
  const clickRecorded = landingCode
    ? recordClick(landingCode)
    : Promise.resolve();

  // Decorate once both the page and the click are ready.
  void Promise.all([pageLoaded, clickRecorded]).then(() => {
    decorate();
    isReady = true;
    for (const callback of waiting.splice(0)) callback(referral());
    window.dispatchEvent(
      new CustomEvent("dayonepartner:ready", {
        detail: { referral: referral() },
      }),
    );
    reportSeen();
  });
}
