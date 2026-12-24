import { clicks } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "../test/harness.ts";
import {
  BROWSER,
  companyWithAffiliate as company,
  PROXY_SECRET,
  track,
} from "../test/tracking.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ proxySecret: PROXY_SECRET });
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

const companyWithAffiliate = (settings: Record<string, unknown> = {}) =>
  company(t, settings);

async function click(
  body: Record<string, unknown>,
  { ip = "203.0.113.7", agent = BROWSER } = {},
) {
  const res = await track(t, "/v1/track/click", body, { ip, agent });
  return {
    res,
    body: (await res.json()) as {
      clickId: string | null;
      expiresAt: string | null;
    },
  };
}

describe("recording clicks", () => {
  it("records a click and tells the browser what to remember, for how long", async () => {
    const { workspaceId } = await companyWithAffiliate();
    const { res, body } = await click({
      key: workspaceId,
      code: "Ada-Lovelace",
      url: "https://acme.example/pricing?via=ada-lovelace",
      referrer: "https://news.example/",
    });
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(body.clickId).toMatch(/^[0-9a-f-]{36}$/);
    const days = (Date.parse(body.expiresAt ?? "") - Date.now()) / 86_400_000;
    expect(days).toBeCloseTo(60, 0);

    const [row] = await t.deps.db.select().from(clicks);
    expect(row).toMatchObject({
      id: body.clickId,
      landingUrl: "https://acme.example/pricing?via=ada-lovelace",
      referrer: "https://news.example/",
    });
    expect(row?.ipHash).toBeTruthy();
    expect(row?.ipHash).not.toContain("203.0.113.7");
  });

  it("counts a repeat visit from the same person within the hour once", async () => {
    const { workspaceId } = await companyWithAffiliate();
    const first = await click({ key: workspaceId, code: "ada-lovelace" });
    const again = await click({ key: workspaceId, code: "ada-lovelace" });
    const someoneElse = await click(
      { key: workspaceId, code: "ada-lovelace" },
      { ip: "198.51.100.2" },
    );
    expect(again.body.clickId).toBe(first.body.clickId);
    expect(someoneElse.body.clickId).not.toBe(first.body.clickId);
    expect(await t.deps.db.select().from(clicks)).toHaveLength(2);
  });

  it("keeps the first click on first-click programs", async () => {
    const { workspaceId } = await companyWithAffiliate({
      attribution: "first_click",
    });
    const first = await click({ key: workspaceId, code: "ada-lovelace" });
    const later = await click(
      { key: workspaceId, code: "ada-lovelace", current: first.body.clickId },
      { ip: "198.51.100.2" },
    );
    expect(later.body.clickId).toBe(first.body.clickId);
    expect(await t.deps.db.select().from(clicks)).toHaveLength(2);
  });

  it.each([
    ["an unknown code", { code: "nobody" }, BROWSER],
    [
      "another workspace's key",
      { key: "ws_other", code: "ada-lovelace" },
      BROWSER,
    ],
    ["a bot", { code: "ada-lovelace" }, "Googlebot/2.1"],
  ])("records nothing for %s", async (_, overrides, agent) => {
    const { workspaceId } = await companyWithAffiliate();
    const { body } = await click({ key: workspaceId, ...overrides }, { agent });
    expect(body).toEqual({ clickId: null, expiresAt: null });
    expect(await t.deps.db.select().from(clicks)).toHaveLength(0);
  });

  it("ignores affiliates who aren't approved", async () => {
    const { workspaceId } = await companyWithAffiliate({ approval: "manual" });
    const { body } = await click({ key: workspaceId, code: "ada-lovelace" });
    expect(body.clickId).toBeNull();
  });

  it("rejects malformed requests", async () => {
    const res = await t.app.request("/v1/track/click", {
      method: "POST",
      body: "not json",
    });
    expect(res.status).toBe(400);
  });
});

it.each(["recovered", "online"])(
  "separates visits days apart from one IP with the %s request first",
  async (order) => {
    const { workspaceId: key } = await companyWithAffiliate({ cookieDays: 7 });
    const body = { key, code: "ada-lovelace" };
    const old = { ...body, visitedAt: Date.now() - 4 * 86400000 };
    const first = await click(order === "recovered" ? old : body);
    const next = await click(order === "recovered" ? body : old);
    expect(first.body.clickId).toBeTruthy();
    expect(next.body.clickId).toBeTruthy();
    expect(first.body.clickId).not.toBe(next.body.clickId);
    const retry = await click(old);
    expect(retry.body.clickId).toBe(
      order === "recovered" ? first.body.clickId : next.body.clickId,
    );
    expect(Date.parse(retry.body.expiresAt ?? "")).toBe(
      old.visitedAt + 7 * 86400000,
    );
    expect(await t.deps.db.select().from(clicks)).toHaveLength(2);
  },
);
