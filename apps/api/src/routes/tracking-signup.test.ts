import { signupEmailHash } from "@dop/core";
import { clicks, signups } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { companyWithAffiliate, PROXY_SECRET, track } from "../test/tracking.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ proxySecret: PROXY_SECRET });
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

/** A company and a click through its affiliate's link. */
async function clicked() {
  const { workspaceId } = await companyWithAffiliate(t);
  const res = await track(t, "/v1/track/click", {
    key: workspaceId,
    code: "ada-lovelace",
  });
  const { clickId } = (await res.json()) as { clickId: string };
  return { workspaceId, clickId };
}

const signup = (body: Record<string, unknown>, agent?: string) =>
  track(t, "/v1/track/signup", body, agent ? { agent } : {});

const recorded = () => t.deps.db.select().from(signups);

describe("recording sign-ups", () => {
  it("keeps a hash of the email against the click, never the address", async () => {
    const { workspaceId, clickId } = await clicked();
    const res = await signup({
      key: workspaceId,
      email: "Grace@Example.com",
      referral: clickId,
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const [row] = await recorded();
    expect(row).toMatchObject({
      workspaceId,
      clickId,
      emailHash: signupEmailHash(workspaceId, "grace@example.com"),
    });
    expect(JSON.stringify(row)).not.toContain("grace");
  });

  it("keeps one sign-up per click, and the first one per address", async () => {
    const { workspaceId, clickId } = await clicked();
    await signup({ key: workspaceId, email: "a@x.test", referral: clickId });
    await signup({ key: workspaceId, email: "b@x.test", referral: clickId });
    expect(await recorded()).toHaveLength(1);

    const other = await track(
      t,
      "/v1/track/click",
      { key: workspaceId, code: "ada-lovelace" },
      { ip: "198.51.100.2" },
    );
    const { clickId: second } = (await other.json()) as { clickId: string };
    await signup({ key: workspaceId, email: "a@x.test", referral: second });
    const rows = await recorded();
    expect(rows.map((row) => row.clickId)).toEqual([clickId]);
  });

  it.each([
    ["an affiliate code, not a click", () => "ada-lovelace"],
    ["an unknown click", () => crypto.randomUUID()],
  ])("records nothing for %s, and answers the same", async (_, referral) => {
    const { workspaceId } = await clicked();
    const res = await signup({
      key: workspaceId,
      email: "a@x.test",
      referral: referral(),
    });
    expect(res.status).toBe(204);
    expect(await recorded()).toEqual([]);
  });

  it("records nothing for another workspace's click", async () => {
    const { clickId } = await clicked();
    const { workspaceId: other } = await companyWithAffiliate(t);
    await signup({ key: other, email: "a@x.test", referral: clickId });
    expect(await recorded()).toEqual([]);
  });

  it("records nothing for a click past the program's cookie window", async () => {
    const { workspaceId, clickId } = await clicked();
    await t.deps.db
      .update(clicks)
      .set({ createdAt: new Date(Date.now() - 61 * 86_400_000) })
      .where(eq(clicks.id, clickId));
    await signup({ key: workspaceId, email: "a@x.test", referral: clickId });
    expect(await recorded()).toEqual([]);
  });

  it("records nothing from a bot", async () => {
    const { workspaceId, clickId } = await clicked();
    await signup(
      { key: workspaceId, email: "a@x.test", referral: clickId },
      "Mozilla/5.0 HeadlessChrome/120.0",
    );
    expect(await recorded()).toEqual([]);
  });

  it("refuses a malformed email", async () => {
    const { workspaceId, clickId } = await clicked();
    const res = await signup({
      key: workspaceId,
      email: "not-an-email",
      referral: clickId,
    });
    expect(res.status).toBe(400);
  });
});

it("queues one payment check with a new signup and never queues the email", async () => {
  const { workspaceId, clickId } = await clicked();
  const report = {
    key: workspaceId,
    email: "buyer@example.test",
    referral: clickId,
  };
  await signup(report);
  await signup(report);
  const [row] = await recorded();
  expect(
    (await t.deps.boss.findJobs("signup-match")).map((job) => job.data),
  ).toEqual([{ signupId: row?.id, livemode: false }]);
});
