import { clicks, signups } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser, parsed } from "../test/programs.ts";
import { companyWithAffiliate, PROXY_SECRET, track } from "../test/tracking.ts";
import { MAX_SIGNUPS_PER_AFFILIATE_PER_DAY } from "../tracking/record-signup.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ proxySecret: PROXY_SECRET });
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

const AFFILIATE_IP = "198.51.100.9";
const CUSTOMER_IP = "203.0.113.50";

/** A company (website acme.example) and a click from `ip`. */
async function clicked(ip = AFFILIATE_IP) {
  const { workspaceId, owner } = await companyWithAffiliate(t);
  const res = await track(
    t,
    "/v1/track/click",
    { key: workspaceId, code: "ada-lovelace" },
    { ip },
  );
  const { clickId } = (await res.json()) as { clickId: string };
  const apiKey = async () =>
    (
      await parsed(
        t.app.request(
          `/v1/workspaces/${workspaceId}/api-keys`,
          asUser(owner, "POST", { name: "Sign-ups" }),
        ),
        z.object({ key: z.string() }),
      )
    ).key;
  return { workspaceId, clickId, apiKey };
}

/** The company's backend reporting a sign-up, as a server does. */
const fromServer = (body: Record<string, unknown>, authorization: string) =>
  t.app.request("/v1/track/signup", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: authorization,
      "User-Agent": "node",
    },
    body: JSON.stringify({ email: "grace@x.test", ...body }),
  });

const signup = (
  body: { key: string; referral: string; email?: string },
  from: { ip: string; origin: string | null },
) => track(t, "/v1/track/signup", { email: "grace@x.test", ...body }, from);

const recorded = () => t.deps.db.select().from(signups);

describe("claiming a customer's email through a sign-up", () => {
  it("is refused from another connection on a site that isn't the company's", async () => {
    const { workspaceId, clickId } = await clicked();
    const res = await signup(
      { key: workspaceId, referral: clickId },
      { ip: CUSTOMER_IP, origin: "https://affiliate-blog.example" },
    );
    expect(res.status).toBe(204);
    expect(await recorded()).toEqual([]);
  });

  it("is refused from a server without an API key, which sends no Origin", async () => {
    const { workspaceId, clickId } = await clicked();
    await signup(
      { key: workspaceId, referral: clickId },
      { ip: CUSTOMER_IP, origin: null },
    );
    expect(await recorded()).toEqual([]);
  });

  it("stops at the daily cap for one affiliate's clicks", async () => {
    const { workspaceId, clickId } = await clicked();
    const [click] = await t.deps.db
      .select()
      .from(clicks)
      .where(eq(clicks.id, clickId));
    if (!click) throw new Error("no click");
    const { id: _, ...copy } = click;
    const others = await t.deps.db
      .insert(clicks)
      .values(
        Array.from({ length: MAX_SIGNUPS_PER_AFFILIATE_PER_DAY }, () => copy),
      )
      .returning({ id: clicks.id });
    await t.deps.db.insert(signups).values(
      others.map((other, i) => ({
        workspaceId,
        clickId: other.id,
        emailHash: `claimed-${i}`,
      })),
    );
    const from = { ip: AFFILIATE_IP, origin: "https://acme.example" };
    await signup({ key: workspaceId, referral: clickId }, from);
    expect(await recorded()).toHaveLength(MAX_SIGNUPS_PER_AFFILIATE_PER_DAY);

    // A day later the affiliate can be credited again.
    await t.deps.db
      .update(signups)
      .set({ createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) })
      .where(eq(signups.workspaceId, workspaceId));
    await signup({ key: workspaceId, referral: clickId }, from);
    expect(await recorded()).toHaveLength(
      MAX_SIGNUPS_PER_AFFILIATE_PER_DAY + 1,
    );
  });
});

describe("a real visitor's sign-up", () => {
  it("counts from the click's own connection, whatever the page", async () => {
    const { workspaceId, clickId } = await clicked(CUSTOMER_IP);
    await signup(
      { key: workspaceId, referral: clickId },
      { ip: CUSTOMER_IP, origin: "https://acme-app.example" },
    );
    const [row] = await recorded();
    const [click] = await t.deps.db
      .select({ ipHash: clicks.ipHash })
      .from(clicks)
      .where(eq(clicks.id, clickId));
    expect(row?.ipHash).toBe(click?.ipHash);
    expect(row?.ipHash).toEqual(expect.any(String));
    expect(row?.otherConnection).toBe(false);
  });

  it("counts from the company's website or its subdomains on another connection", async () => {
    for (const origin of [
      "https://acme.example",
      "https://app.acme.example",
      "https://www.acme.example",
    ]) {
      await resetDatabase(t.databaseUrl);
      const { workspaceId, clickId } = await clicked(AFFILIATE_IP);
      await signup(
        { key: workspaceId, referral: clickId },
        { ip: CUSTOMER_IP, origin },
      );
      const rows = await recorded();
      expect(rows, origin).toHaveLength(1);
      // Marked, so a sale it credits is held for review.
      expect(rows[0]?.otherConnection).toBe(true);
    }
  });
});

describe("a sign-up reported by the company's server with its API key", () => {
  it("is recorded from the server's own connection, with no Origin", async () => {
    const { workspaceId, clickId, apiKey } = await clicked(AFFILIATE_IP);
    const res = await fromServer(
      { key: workspaceId, referral: clickId },
      `Bearer ${await apiKey()}`,
    );
    expect(res.status).toBe(204);
    const rows = await recorded();
    expect(rows).toHaveLength(1);
    // Trusted: a sale it credits isn't held for review.
    expect(rows[0]?.otherConnection).toBe(false);
    expect(rows[0]?.ipHash).toBeNull();
  });

  it("is refused with a key that isn't one of the workspace's", async () => {
    const { workspaceId, clickId } = await clicked();
    const other = await clicked();
    for (const authorization of [
      `Bearer ${await other.apiKey()}`,
      "Bearer dop_api_not-a-real-key",
      "Bearer some-agent-token",
    ]) {
      const res = await fromServer(
        { key: workspaceId, referral: clickId },
        authorization,
      );
      expect(res.status, authorization).toBe(401);
      expect(await res.json()).toEqual({ error: "invalid_api_key" });
    }
    expect(await recorded()).toEqual([]);
  });

  it("still stops at the daily cap", async () => {
    const { workspaceId, clickId, apiKey } = await clicked();
    const [click] = await t.deps.db
      .select()
      .from(clicks)
      .where(eq(clicks.id, clickId));
    if (!click) throw new Error("no click");
    const { id: _, ...copy } = click;
    const others = await t.deps.db
      .insert(clicks)
      .values(
        Array.from({ length: MAX_SIGNUPS_PER_AFFILIATE_PER_DAY }, () => copy),
      )
      .returning({ id: clicks.id });
    await t.deps.db.insert(signups).values(
      others.map((other, i) => ({
        workspaceId,
        clickId: other.id,
        emailHash: `claimed-${i}`,
      })),
    );
    await fromServer(
      { key: workspaceId, referral: clickId },
      `Bearer ${await apiKey()}`,
    );
    expect(await recorded()).toHaveLength(MAX_SIGNUPS_PER_AFFILIATE_PER_DAY);
  });
});
