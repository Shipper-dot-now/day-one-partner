// Day One Partner tracking script, served verbatim from GET /t.js. Companies
// add it to every page of their marketing site and app:
//   <script src="https://<dashboard>/t.js" data-key="<workspace id>" defer></script>
//
// When a visitor lands from an affiliate link (?ref=jane or ?via=jane) it
// records the click with us and remembers the click id we return, for as long
// as the program says, in a first-party cookie on the site's registrable
// domain (so app.example.com sees what example.com stored), with localStorage
// as a fallback. Until we answer, or if we can't be reached, it holds the code
// itself, which credits the affiliate too. The referral then reaches the
// company's payment provider:
// - automatically, on Stripe Payment Links, Pricing Tables and Buy Buttons
//   (as client_reference_id), the way Rewardful, Tolt and Dub do it, on
//   Polar checkout links (as reference_id) and on Paddle's no-code
//   buttons (as data-custom-data);
// - by the company passing window.DayOnePartner.referral() as
//   client_reference_id (or metadata.dop_referral) when creating a Stripe
//   Checkout Session, customer or subscription, as customData.dop_referral
//   to Paddle.Checkout.open, or as metadata.dop_referral on a Polar
//   checkout.
// At sign-up, window.DayOnePartner.signup(email) lets a later payment under
// that email be credited even from another device (see docs/tracking.md).
// window.DayOnePartner.offer() says which program referred the visitor and
// the Stripe coupon it gives them, for a pricing page.
// It also tells us it's live on the site, which powers the dashboard's
// "Check my setup": at most twice a day per browser, and not again for days
// once we've said it's already on file (the answer's backoffMs).
//
// Kept dependency-free and small; tracker.test.ts runs this exact file. It's
// a block, not a wrapper function: its consts (functions included) stay
// private to the script, which browsers load as a classic script.
{
  const STORAGE_KEY = "dop_ref";
  // Every link parameter FirstPromoter, Tolt and Rewardful read, so an
  // affiliate's link from any of them still credits them here.
  const PARAMS = [
    "fpr",
    "via",
    "fp_ref",
    "deal",
    "ref",
    "_from",
    "_by",
    "_go",
    "_get",
    "a",
    "tolt",
    "aff",
    "lmref",
    "tap_s",
    "afmc",
    "f2f-ref",
    "join",
    "ali",
  ];
  // The cookies FirstPromoter, Tolt and Rewardful left, and how to read the
  // affiliate's code from each: a visitor who clicked an old link before the
  // switch still credits that affiliate.
  const OLD_COOKIES = [
    ["_fprom_ref", (value) => value],
    ["tolt_data", (value) => JSON.parse(value)?.partner_id],
    ["rewardful.referral", (value) => JSON.parse(value)?.affiliate?.token],
  ];
  const OLD_COOKIE_TRIED = "dop_old_cookie";
  const DAY_MS = 86400000;
  const PENDING = "dop_pending";
  const CLICK_TIMEOUT_MS = 3000;
  // Also satisfies Stripe's client_reference_id rules (≤200 chars, [\w-]).
  const VALID_CODE = /^[A-Za-z0-9_-]{1,64}$/;
  const PAYMENT_LINK = /^https:\/\/buy\.stripe\.com\//;
  // Polar checkout links (buy.polar.sh/polar_cl_…, and the sandbox's).
  const POLAR_LINK = /^https:\/\/([a-z0-9-]+\.)*polar\.sh\/.*polar_cl_/;
  // Marks the client_reference_id this script set, so it can update its own
  // later without ever touching one the site set.
  const SET_BY_US = "data-dop-referral";
  const SEEN_KEY = "dop_seen";
  const SEEN_EVERY_MS = 12 * 60 * 60 * 1000;
  // The longest wait we accept when our answer says to back off.
  const SEEN_MAX_BACKOFF_MS = 30 * 24 * 60 * 60 * 1000;

  /** The one valid code in `values`, or null when there's none or several. */
  const single = (values) =>
    values.length === 1 && values[0] && VALID_CODE.test(values[0])
      ? values[0]
      : null;

  /**
   * The portal clears built-in parameters and writes via. Only this script
   * knows a custom parameter, so a stale one on a pasted URL must not
   * override via. Built-in campaign preferences still disambiguate imports.
   */
  const readParam = () => {
    const query = new URLSearchParams(window.location.search);
    const preferred = document.currentScript?.getAttribute(
      "data-referral-param",
    );
    if (
      preferred &&
      query.has(preferred) &&
      (PARAMS.includes(preferred) || !query.has("via"))
    )
      return single(query.getAll(preferred));
    const present = PARAMS.filter((name) => query.has(name));
    const values = present.flatMap((name) => query.getAll(name));
    if (values.length !== present.length) return null;
    return single([...new Set(values)]);
  };

  /** A cookie's decoded value, or null. */
  const cookieValue = (name) => {
    const prefix = `${name}=`;
    const found = document.cookie
      .split("; ")
      .find((cookie) => cookie.startsWith(prefix));
    if (!found) return null;
    try {
      return decodeURIComponent(found.slice(prefix.length));
    } catch {
      return null;
    }
  };

  /**
   * The affiliate code an old platform's cookie still holds, once per code
   * per browser (an unknown one isn't asked about again), or null.
   */
  const oldCookieCode = () => {
    for (const [name, codeOf] of OLD_COOKIES) {
      const value = cookieValue(name);
      let code = null;
      try {
        code = value && codeOf(value);
      } catch {
        // Not the shape we know: nothing to recover from it.
      }
      if (typeof code !== "string" || !VALID_CODE.test(code)) continue;
      try {
        if (window.localStorage.getItem(OLD_COOKIE_TRIED) === code) return null;
        window.localStorage.setItem(OLD_COOKIE_TRIED, code);
      } catch {
        return null;
      }
      return code;
    }
    return null;
  };

  const writeCookie = (key, value, expiresAt) => {
    const attributes = [
      `expires=${new Date(expiresAt).toUTCString()}`,
      "path=/",
      "SameSite=Lax",
      window.location.protocol === "https:" ? "Secure" : "",
    ].filter(Boolean);
    const cookie = `${key}=${encodeURIComponent(value)}`;

    // Try the widest domain first; browsers refuse public suffixes like
    // co.uk, so the first one that sticks is the registrable domain.
    const labels = window.location.hostname.split(".");
    for (let i = labels.length - 2; i >= 0; i--) {
      const domain = labels.slice(i).join(".");
      // biome-ignore lint/suspicious/noDocumentCookie: a first-party cookie the site's own pages read back is this script's whole job, and the Cookie Store API isn't available in every browser.
      document.cookie = [cookie, `domain=${domain}`, ...attributes].join("; ");
      if (cookieValue(key) === value) return;
    }
    // biome-ignore lint/suspicious/noDocumentCookie: see above.
    document.cookie = [cookie, ...attributes].join("; ");
  };

  const stored = (key) => {
    try {
      return JSON.parse(window.localStorage.getItem(key) || "null");
    } catch {
      return null;
    }
  };

  const read = (key) => {
    const cookie = cookieValue(key);
    if (cookie) return cookie;
    const saved = stored(key);
    if (!(saved?.expiresAt > Date.now())) return null;
    // Cookies cross subdomains. A completed checkout page can clear a
    // visit that this host's localStorage still has pending.
    if (key === PENDING && cookieValue(STORAGE_KEY)) {
      try {
        window.localStorage.removeItem(PENDING);
      } catch {
        // The shared cookie still takes precedence.
      }
      return null;
    }
    return saved.value;
  };

  const save = (key, value, expiresAt, visitedAt) => {
    writeCookie(key, value, expiresAt);
    try {
      if (value)
        window.localStorage.setItem(
          key,
          JSON.stringify({ value, expiresAt, visitedAt }),
        );
      else window.localStorage.removeItem(key);
    } catch {
      // Storage can be disabled; the cookie still carries the referral.
    }
  };

  const referral = () => read(STORAGE_KEY);

  const script = document.currentScript;
  const workspaceKey = script?.getAttribute("data-key") ?? null;
  // Clicks go to wherever this script was loaded from.
  const apiOrigin = script?.src ? new URL(script.src).origin : null;

  const CLICK_ID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  // Optional campaign details must fit the API even on long landing URLs.
  const pageUrl = (value) => (value && value.length <= 2048 ? value : null);

  const postClick = async ({ code, at }, current, signal) => {
    const response = await fetch(`${apiOrigin}/v1/track/click`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({
        key: workspaceKey,
        code,
        visitedAt: at,
        url: at === undefined ? pageUrl(window.location.href) : null,
        referrer: at === undefined ? pageUrl(document.referrer) : null,
        current,
      }),
      signal,
    });
    if (!response.ok) throw new Error("Click unavailable");
    return response.json();
  };

  // Keep the first visit and the most recent ones within cookie limits.
  // The pending list never goes to checkout. Only the server can decide
  // which of these visits is still eligible and which program wins.
  const pending = () => {
    try {
      const data = JSON.parse(read(PENDING) || "null");
      if (data?.key !== workspaceKey) return [];
      return data.visits.filter(
        ({ code, at }) =>
          VALID_CODE.test(code) && Number.isSafeInteger(at) && at >= 0,
      );
    } catch {
      return [];
    }
  };

  const queueVisit = (code, visits) => {
    const at = Date.now();
    if (visits.length >= 16) visits.splice(1, visits.length - 15);
    const value = JSON.stringify({
      key: workspaceKey,
      visits: [...visits, { code, at }],
    });
    save(PENDING, value, at + 365 * DAY_MS);
    // One day is the shortest possible program. Beyond that wait for
    // confirmation, even when the pending list can still be recovered.
    if (!referral()) save(STORAGE_KEY, code, at + DAY_MS, at);
    visits.push({ code });
  };

  // The old tracker kept bare codes for 60 days. A cookie alone
  // has no readable expiry, so it cannot prove when the visit happened.
  const recoverLegacy = (current, visits) => {
    if (!current || !VALID_CODE.test(current)) return;
    const saved = stored(STORAGE_KEY);
    const at = saved?.visitedAt ?? saved?.expiresAt - 60 * DAY_MS;
    if (saved?.value === current && Number.isSafeInteger(at) && at >= 0)
      visits.push({ code: current, at });
    if (!visits.length || at + DAY_MS <= Date.now()) save(STORAGE_KEY, "", 0);
  };

  const recordClick = async (code) => {
    if (!workspaceKey || !apiOrigin) {
      if (code) save(STORAGE_KEY, code, Date.now() + DAY_MS, Date.now());
      return;
    }
    const current = referral();
    const visits = pending();
    const id = CLICK_ID.test(current) ? current : null;
    // The previous click can expire while tracking is paused. Use only
    // the time left on a pending visit, never a new day from this retry.
    if (!current && visits.length) {
      const now = Date.now();
      const visit = visits.find(({ at }) => at <= now && now < at + DAY_MS);
      if (visit) save(STORAGE_KEY, visit.code, visit.at + DAY_MS, visit.at);
    }
    if (!id && !visits.length) recoverLegacy(current, visits);
    if (code) queueVisit(code, visits);
    if (!visits.length || typeof fetch !== "function") return;
    await sendVisits(visits, id);
  };

  const sendVisits = async (visits, current) => {
    let id = current;
    const snapshot = read(PENDING);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CLICK_TIMEOUT_MS);
    try {
      for (const visit of visits) {
        // Legacy recoveries have no pending list. Another tab can start
        // and finish a visit while we wait, leaving the list empty again.
        const selected = referral();
        const answer = await postClick(visit, id, controller.signal);
        if (
          answer.retry ||
          read(PENDING) !== snapshot ||
          referral() !== selected
        )
          return;
        if (answer.clickId && answer.clickId !== id) {
          id = answer.clickId;
          save(STORAGE_KEY, id, Date.parse(answer.expiresAt));
        }
      }
      if (!id) save(STORAGE_KEY, "", 0);
      save(PENDING, "", 0);
    } catch {
      // Leave both the prior selection and pending visits for recovery.
    } finally {
      clearTimeout(timer);
    }
  };

  /**
   * What to set a checkout's client_reference_id to (null clears it), or
   * undefined to leave it: one the site set, or one already current.
   */
  const nextValue = (current, setByUs, value) =>
    current !== setByUs || current === value ? undefined : value;

  const mark = (element, value) => {
    if (value) element.setAttribute(SET_BY_US, value);
    else element.removeAttribute(SET_BY_US);
  };

  /** The query parameter a checkout link takes the referral in, if any. */
  const linkParam = (href) => {
    if (PAYMENT_LINK.test(href)) return "client_reference_id";
    if (POLAR_LINK.test(href)) return "reference_id";
    return null;
  };

  const decorateLinks = (value) => {
    for (const link of document.querySelectorAll("a[href]")) {
      const param = linkParam(link.href);
      if (!param) continue;
      const url = new URL(link.href);
      const next = nextValue(
        url.searchParams.get(param),
        link.getAttribute(SET_BY_US),
        value,
      );
      if (next === undefined) continue;
      if (next) url.searchParams.set(param, next);
      else url.searchParams.delete(param);
      mark(link, next);
      link.href = url.toString();
    }
  };

  const customData = (value) => JSON.stringify({ dop_referral: value });

  /**
   * Paddle's no-code buttons (class paddle_button) pass data-custom-data to
   * the checkout, which Paddle copies to the subscription and renewals.
   */
  const decoratePaddle = (value) => {
    for (const button of document.querySelectorAll(".paddle_button")) {
      const ours = button.getAttribute(SET_BY_US);
      const current = button.getAttribute("data-custom-data");
      const theirs = current !== null && current !== (ours && customData(ours));
      if (theirs || (ours ?? null) === value) continue;
      if (value) button.setAttribute("data-custom-data", customData(value));
      else button.removeAttribute("data-custom-data");
      mark(button, value);
    }
  };

  const decorateElements = (value) => {
    for (const element of document.querySelectorAll(
      "stripe-pricing-table, stripe-buy-button",
    )) {
      const next = nextValue(
        element.getAttribute("client-reference-id"),
        element.getAttribute(SET_BY_US),
        value,
      );
      if (next === undefined) continue;
      if (next) element.setAttribute("client-reference-id", next);
      else element.removeAttribute("client-reference-id");
      mark(element, next);
    }
  };

  /**
   * Adds the referral to the no-code checkouts on the page (Stripe's,
   * Polar's links and Paddle's buttons), or updates the one it added
   * earlier. Never overwrites a value the site set itself. Call again after
   * rendering new checkout elements in a single-page app (a click on a
   * checkout link also runs it).
   */
  const decorate = () => {
    const value = referral();
    decorateLinks(value);
    decorateElements(value);
    decoratePaddle(value);
  };

  /** A click on a checkout link carries the referral, even mid-load. */
  const onClick = (event) => {
    const link = event.target?.closest?.("a[href]");
    if (link && linkParam(link.href)) decorate();
  };

  /**
   * Tells us the script is live on this site, so "Check my setup" can
   * confirm it. At most once every SEEN_EVERY_MS per browser, and not for
   * longer once we answer { backoffMs } (the host is already on file);
   * best effort.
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
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((answer) => {
        const wait = Math.min(Number(answer?.backoffMs), SEEN_MAX_BACKOFF_MS);
        // SEEN_KEY holds the time of the last report, so a later one is
        // due `wait` from now when it's set that far ahead of the last.
        if (wait > SEEN_EVERY_MS)
          window.localStorage.setItem(
            SEEN_KEY,
            String(Date.now() + wait - SEEN_EVERY_MS),
          );
      })
      .catch(() => {});
  };

  let recovery;
  const recover = () => {
    recovery ??= recordClick(null).then(() => {
      recovery = null;
      decorate();
    });
    return recovery;
  };

  const waiting = [];
  let isReady = false;

  /** Runs `callback(referral)` once the referral is known. */
  const ready = (callback) => {
    if (!isReady) waiting.push(callback);
    else if (pending().length) void recover().then(() => callback(referral()));
    else callback(referral());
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

  // One lookup per referral per page; a failed one is asked again.
  const offers = new Map();

  const askOffer = (value) =>
    fetch(`${apiOrigin}/v1/track/offer`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ key: workspaceKey, referral: value }),
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((answer) =>
        typeof answer?.program === "string"
          ? { program: answer.program, coupon: answer.coupon ?? null }
          : null,
      );

  /**
   * What the referred visitor is offered: { program, coupon }, the slug of
   * their affiliate's program and the Stripe coupon ID it gives (or null),
   * or null when no affiliate referred them. Resolves once the referral is
   * known; never rejects. A checkout server should ask us itself (POST
   * /v1/track/offer) rather than trust a coupon the browser sends.
   */
  const offer = () =>
    new Promise((resolve) => {
      ready((value) => {
        if (
          !(value && workspaceKey && apiOrigin && typeof fetch === "function")
        )
          return resolve(null);
        if (!offers.has(value))
          offers.set(
            value,
            askOffer(value).catch(() => offers.delete(value) && null),
          );
        resolve(offers.get(value));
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
  window.DayOnePartner.offer = offer;

  const landingCode = readParam() ?? (referral() ? null : oldCookieCode());
  const clickRecorded = recordClick(landingCode);
  let reconnected = false;
  window.addEventListener?.("online", () => {
    if (!isReady) reconnected = true;
    else if (pending().length) void recover();
  });

  // Refresh open checkout controls after another tab selects a click.
  // Subdomains share cookies but receive no localStorage event.
  window.addEventListener?.("storage", (event) => {
    if (event.key === STORAGE_KEY) decorate();
  });
  window.addEventListener?.("focus", decorate);

  // Capture phase, so the link is updated before the browser follows it.
  document.addEventListener("click", onClick, true);
  // Decorate as soon as the page is ready, then again with the click we chose.
  void pageLoaded.then(decorate);
  void Promise.all([pageLoaded, clickRecorded]).then(async () => {
    if (reconnected && pending().length) await recover();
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
