import { clicks, programs, referralCodes, signups } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { createTestApp, signUp, type TestApp } from "../test/harness.ts";
import { asUser } from "../test/programs.ts";
import { companyWithAffiliate, PROXY_SECRET, track } from "../test/tracking.ts";
import { browser } from "../tracking/fake-browser.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ proxySecret: PROXY_SECRET });
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

async function site(
  attribution: "first_click" | "last_click",
  cookieDays = 60,
) {
  const { workspaceId } = await companyWithAffiliate(t, {
    slug: "partners",
    attribution,
    cookieDays,
  });
  const bea = await signUp(t.app, "bea@example.test", "Bea");
  const applied = await t.app.request(
    "/v1/programs/partners/applications",
    asUser(bea, "POST", {}),
  );
  expect(applied.ok).toBe(true);
  const jar = new Map<string, { value: string; domain: string }>();
  const storage = new Map<string, string>();
  const statuses: number[] = [];
  function visit(
    code: string | null,
    network?: "offline" | "retry" | "loading" | Promise<void>,
    checkout = false,
  ) {
    const host = checkout ? "app.acme.example" : "acme.example";
    return browser(`https://${host}/${code ? `?via=${code}` : ""}`, {
      jar,
      loading: network === "loading",
      storage: checkout ? new Map() : storage,
      dataKey: workspaceId,
      links: ["https://buy.stripe.com/demo"],
      fetch: async (url, init) => {
        if (url.endsWith("/seen")) return new Response(null, { status: 204 });
        if (
          network === "offline" ||
          network === "retry" ||
          network === "loading"
        ) {
          if (network !== "offline") network = undefined;
          throw new Error("offline");
        }
        const response = await track(
          t,
          new URL(url).pathname,
          JSON.parse(String(init.body)),
        );
        statuses.push(response.status);
        await network;
        return response;
      },
    });
  }
  return { visit, statuses, workspaceId };
}

function ready(page: ReturnType<typeof browser>) {
  return new Promise<string | null>((resolve) => page.tracker.ready(resolve));
}

async function selected(page: ReturnType<typeof browser>) {
  const id = await ready(page);
  expect(page.anchors[0]?.href).toBe(
    `https://buy.stripe.com/demo?client_reference_id=${id}`,
  );
  const [row] = await t.deps.db
    .select({ code: referralCodes.code })
    .from(clicks)
    .innerJoin(referralCodes, eq(referralCodes.id, clicks.referralCodeId))
    .where(eq(clicks.id, id ?? ""));
  return row?.code;
}

it.each([
  ["last_click", "bea"],
  ["first_click", "ada-lovelace"],
] as const)(
  "resolves a saved code before the next visit under %s",
  async (rule, winner) => {
    const { visit, statuses } = await site(rule);
    expect(await ready(visit("ada-lovelace", "offline"))).toBe("ada-lovelace");
    const page = visit("bea");
    await ready(page);
    expect(statuses).not.toContain(400);
    expect(await selected(page)).toBe(winner);
  },
);

it("does not let a delayed response overwrite the later selected click", async () => {
  const { visit, statuses } = await site("last_click");
  const gate = Promise.withResolvers<void>();
  const slow = visit("ada-lovelace", gate.promise);
  while (statuses.length === 0) await slow.settle();
  const fast = visit("bea");
  const last = await ready(fast);
  gate.resolve();
  expect(await ready(slow)).toBe(last);
  expect(await selected(slow)).toBe("bea");
  expect(statuses.every((status) => status === 200)).toBe(true);
});

it.each([
  ["first_click", "ada-lovelace"],
  ["last_click", "bea"],
] as const)(
  "keeps the recorded click offline then applies %s on a direct return",
  async (rule, winner) => {
    const { visit } = await site(rule);
    const first = await ready(visit("ada-lovelace"));
    expect(await ready(visit("bea", "offline"))).toBe(first);
    expect(await selected(visit(null))).toBe(winner);
    expect(await selected(visit(null))).toBe(winner);
    expect(await t.deps.db.select().from(clicks)).toHaveLength(2);
  },
);

it.each([1, 7])(
  "checks a three day old offline visit against a %i day program",
  async (days) => {
    const { visit } = await site("last_click", days);
    const now = Date.now;
    const arrival = now() - 3 * 86400000;
    try {
      Date.now = () => arrival;
      expect(await ready(visit("ada-lovelace", "offline"))).toBe(
        "ada-lovelace",
      );
    } finally {
      Date.now = now;
    }
    const page = visit(null);
    const value = await ready(page);
    if (days === 1) {
      expect(value).toBeNull();
      expect(page.anchors[0]?.href).toBe("https://buy.stripe.com/demo");
      expect(await t.deps.db.select().from(clicks)).toHaveLength(0);
    } else {
      expect(value).toMatch(/^[a-f0-9-]{36}$/);
      const saved = JSON.parse(page.storage.get("dop_ref") ?? "{}");
      expect(saved.expiresAt).toBe(arrival + days * 86400000);
    }
  },
);

it("retries before checkout on the same page without waiting for another visit", async () => {
  const { visit } = await site("last_click");
  const first = await ready(visit("ada-lovelace"));
  const page = visit("bea", "retry");
  expect(await ready(page)).toBe(first);
  expect(await selected(page)).toBe("bea");
});

it("does not replay a pending visit already resolved on a different subdomain", async () => {
  const { visit, statuses } = await site("last_click");
  await ready(visit("ada-lovelace", "offline"));
  expect(await selected(visit("bea", undefined, true))).toBe("bea");
  const count = statuses.length;
  expect(await selected(visit(null))).toBe("bea");
  expect(statuses).toHaveLength(count);
});

it("recovers a legacy code using its saved lifetime without renewing an expired visit", async () => {
  const { visit } = await site("first_click", 1);
  const original = visit(null);
  await ready(original);
  original.storage.set(
    "dop_ref",
    JSON.stringify({
      value: "ada-lovelace",
      expiresAt: Date.now() + 57 * 86400000,
    }),
  );
  expect(await selected(visit("bea"))).toBe("bea");
  expect(await t.deps.db.select().from(clicks)).toHaveLength(1);
});

it("accepts a long campaign URL after an offline click", async () => {
  const { visit, statuses } = await site("last_click");
  await ready(visit("ada-lovelace", "offline"));
  const page = visit(`bea&utm_content=${"x".repeat(2200)}`);
  await ready(page);
  expect(statuses).toEqual([200, 200]);
  expect(await selected(page)).toBe("bea");
});

it("resolves an unknown offline code and a valid one before a third visit", async () => {
  const { visit, statuses } = await site("first_click");
  await ready(visit("retired", "offline"));
  await ready(visit("bea", "offline"));
  expect(await selected(visit("ada-lovelace"))).toBe("bea");
  expect(statuses).toEqual([200, 200, 200]);
});

it("recovers a second visit when connectivity returns before the DOM is ready", async () => {
  const { visit } = await site("last_click");
  await ready(visit("ada-lovelace"));
  const page = visit("bea", "loading");
  await page.settle();
  page.reconnect();
  page.finishLoading();
  expect(await selected(page)).toBe("bea");
  expect(await t.deps.db.select().from(clicks)).toHaveLength(2);
});

it.each(["offer", "signup", "first click"])(
  "uses the original offline visit for %s when a program shortens its window",
  async (action) => {
    const { workspaceId: key, visit } = await site("first_click", 7);
    const visitedAt = Date.now() - 5 * 86400000;
    const res = await track(t, "/v1/track/click", {
      key,
      code: "ada-lovelace",
      visitedAt,
    });
    const { clickId: referral } = (await res.json()) as { clickId: string };
    expect(referral).toBeTruthy();
    await t.deps.db
      .update(programs)
      .set({ cookieDays: 2 })
      .where(eq(programs.workspaceId, key));
    if (action === "offer") {
      const offer = await track(t, "/v1/track/offer", { key, referral });
      expect(await offer.json()).toEqual({ program: null, coupon: null });
    } else if (action === "signup") {
      const signup = await track(t, "/v1/track/signup", {
        key,
        referral,
        email: "user@acme.test",
      });
      expect(signup.status).toBe(204);
      expect(await t.deps.db.select().from(signups)).toEqual([]);
    } else {
      const page = visit(null);
      await ready(page);
      page.storage.set(
        "dop_ref",
        JSON.stringify({
          value: referral,
          expiresAt: visitedAt + 7 * 86400000,
        }),
      );
      expect(await selected(visit("bea"))).toBe("bea");
    }
  },
);

it.each([
  ["last_click", "before both"],
  ["first_click", "before both"],
  ["last_click", "after Carol"],
  ["last_click", "after both"],
  ["first_click", "after both"],
] as const)(
  "keeps the %s winner when the middle tab finishes after Carol and Ada finishes %s",
  async (rule, order) => {
    const { visit, statuses } = await site(rule);
    const carol = await signUp(t.app, "carol@example.test", "Carol");
    const result = await t.app.request(
      "/v1/programs/partners/applications",
      asUser(carol, "POST", {}),
    );
    expect(result.ok).toBe(true);
    const first = Promise.withResolvers<void>();
    const start = order === "before both";
    const ada = visit("ada-lovelace", start ? undefined : first.promise);
    if (start) expect(await selected(ada)).toBe("ada-lovelace");
    else while (!statuses.length) await ada.settle();
    const gate = Promise.withResolvers<void>();
    const slow = visit("bea", gate.promise);
    while (statuses.length < 2) await slow.settle();
    const winner = rule === "last_click" ? "carol" : "ada-lovelace";
    expect(await selected(visit("carol"))).toBe(winner);
    if (order === "after Carol") {
      first.resolve();
      expect(await selected(ada)).toBe(winner);
    }
    gate.resolve();
    await ready(slow);
    if (order === "after both") first.resolve();
    if (!start) expect(await selected(ada)).toBe(winner);
    expect(await selected(visit(null))).toBe(winner);
    expect(await selected(slow)).toBe(winner);
    expect(statuses.every((status) => status === 200)).toBe(true);
    expect(await t.deps.db.select().from(clicks)).toHaveLength(3);
  },
);
