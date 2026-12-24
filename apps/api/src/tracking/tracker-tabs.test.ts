import { expect, it } from "vitest";
import { browser } from "./fake-browser.ts";

it.each(["recorded", "unknown"])(
  "ignores a late %s legacy recovery after another tab selected a new click",
  async (result) => {
    const now = Date.now();
    const expiresAt = now + 60 * 86400000;
    const storage = new Map([
      ["dop_ref", JSON.stringify({ value: "bea", expiresAt })],
    ]);
    const jar = new Map<string, { value: string; domain: string }>();
    const options = { storage, jar, dataKey: "ws_test" };
    const delayed = Promise.withResolvers<Response>();
    const old = browser("https://acme.example/plans", {
      ...options,
      fetch: (url) =>
        url.endsWith("/click")
          ? delayed.promise
          : Promise.resolve(new Response(null, { status: 204 })),
    });
    const answer = (clickId: string | null) =>
      Response.json({ clickId, expiresAt: new Date(expiresAt) });
    const bea = crypto.randomUUID();
    const carol = crypto.randomUUID();
    const latest = browser("https://acme.example/?via=carol", {
      ...options,
      fetch: (url, init) => {
        if (!url.endsWith("/click"))
          return Promise.resolve(new Response(null, { status: 204 }));
        return Promise.resolve(
          answer(JSON.parse(String(init.body)).code === "carol" ? carol : bea),
        );
      },
    });
    expect(await new Promise((resolve) => latest.tracker.ready(resolve))).toBe(
      carol,
    );
    delayed.resolve(answer(result === "recorded" ? bea : null));
    await new Promise((resolve) => old.tracker.ready(resolve));
    const checkout = browser("https://acme.example/buy", options);
    expect(checkout.tracker.referral()).toBe(carol);
    expect(JSON.parse(storage.get("dop_ref") ?? "{}").value).toBe(carol);
  },
);

it.each(["same origin", "another subdomain"])(
  "updates open checkout controls when a tab on %s finishes a newer visit",
  async (origin) => {
    const ada = crypto.randomUUID();
    const bea = crypto.randomUUID();
    const options = {
      dataKey: "ws_test",
      fetch: (url: string, init: RequestInit) => {
        if (!url.endsWith("/click"))
          return Promise.resolve(new Response(null, { status: 204 }));
        const code = JSON.parse(String(init.body)).code;
        return Promise.resolve(
          Response.json({
            clickId: code === "ada" ? ada : bea,
            expiresAt: new Date(Date.now() + 86400000),
          }),
        );
      },
    };
    const custom = JSON.stringify({ order: "merchant" });
    const old = browser("https://acme.example/?via=ada", {
      ...options,
      stripeElements: 2,
      paddleButtons: [null, custom],
      links: ["https://buy.polar.sh/polar_cl_test"],
    });
    const ready = (page: typeof old) =>
      new Promise((resolve) => page.tracker.ready(resolve));
    expect(await ready(old)).toBe(ada);
    const [table, owned] = old.elements;
    expect(table?.getAttribute("client-reference-id")).toBe(ada);
    owned?.setAttribute("client-reference-id", "merchant");
    const shared = origin === "same origin";
    const host = shared ? "acme.example" : "app.acme.example";
    const latest = browser(`https://${host}/?via=bea`, {
      ...options,
      jar: old.jar,
      storage: shared ? old.storage : new Map(),
    });
    expect(await ready(latest)).toBe(bea);
    if (shared)
      old.dispatch(Object.assign(new Event("storage"), { key: "dop_ref" }));
    else old.dispatch(new Event("focus"));
    expect(old.tracker.referral()).toBe(bea);
    expect(table?.getAttribute("client-reference-id")).toBe(bea);
    expect(owned?.getAttribute("client-reference-id")).toBe("merchant");
    expect(old.paddleButtons[0]?.getAttribute("data-custom-data")).toBe(
      JSON.stringify({ dop_referral: bea }),
    );
    expect(old.paddleButtons[1]?.getAttribute("data-custom-data")).toBe(custom);
    expect(old.anchors[0]?.href).toBe(
      `https://buy.polar.sh/polar_cl_test?reference_id=${bea}`,
    );
  },
);
