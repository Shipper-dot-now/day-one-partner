import { money } from "@dop/core";
import { billingCharges, freeWorkspaces, user } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BillingJson } from "../billing/json.ts";
import { commissionCompany } from "../test/commission-company.ts";
import { createTestApp, signUp, type TestApp } from "../test/harness.ts";
import { asUser, parsed } from "../test/programs.ts";

const STAFF = "staff@dayonepartner.test";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({
    staffEmails: [STAFF],
    billing: {
      defaults: {
        priceId: "price_zero",
        plan: {
          model: "monthly_fee",
          freeUpTo: money(1_000_000n, "USD"),
          fee: money(4_900n, "USD"),
        },
        basis: "affiliate_revenue",
      },
      webhookSecret: "whsec_billing_test",
    },
  });
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

/** A signed-in user with a verified email. */
async function person(email: string) {
  const cookie = await signUp(t.app, email);
  await t.deps.db
    .update(user)
    .set({ emailVerified: true })
    .where(eq(user.email, email));
  return cookie;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** A workspace owing October's fee for 8 days with no card: locked. */
async function lockedCompany() {
  const c = await commissionCompany(t);
  await t.deps.db.insert(billingCharges).values({
    workspaceId: c.workspaceId,
    livemode: false,
    month: "2026-10",
    usage: 1_200_000n,
    amount: 4_900n,
    standalone: true,
    createdAt: new Date(Date.now() - 8 * DAY_MS),
  });
  const get = (path: string) =>
    t.app.request(`${c.base}${path}`, asUser(c.cookie, "GET"));
  return { ...c, get };
}

const setFree = (workspaceId: string, cookie: string, free: boolean) =>
  t.app.request(
    `/v1/staff/workspaces/${workspaceId}/free`,
    asUser(cookie, "PUT", { free }),
  );

describe("free workspaces", () => {
  it("unlocks a workspace that owes a fee, and shows it as free", async () => {
    const c = await lockedCompany();
    expect((await c.get("/programs")).status).toBe(402);

    const staff = await person(STAFF);
    const saved = await setFree(c.workspaceId, staff, true);
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({
      workspaceId: c.workspaceId,
      free: true,
    });

    expect((await c.get("/programs")).status).toBe(200);
    const billing = await parsed(c.get("/billing"), BillingJson);
    expect(billing).toMatchObject({
      enabled: false,
      free: true,
      plan: null,
      standing: null,
    });

    // Ending the exemption brings the owed fee back.
    expect((await setFree(c.workspaceId, staff, false)).status).toBe(200);
    expect((await c.get("/programs")).status).toBe(402);
  });

  it("only lets staff set it", async () => {
    const c = await lockedCompany();
    const outsider = await person(`${crypto.randomUUID()}@x.test`);
    expect((await setFree(c.workspaceId, outsider, true)).status).toBe(403);
    // The workspace's own owner isn't staff either.
    expect((await setFree(c.workspaceId, c.cookie, true)).status).toBe(403);
    expect((await setFree(c.workspaceId, "", true)).status).toBe(401);
    expect(await t.deps.db.select().from(freeWorkspaces)).toEqual([]);
    expect((await c.get("/programs")).status).toBe(402);
  });

  it("reads back for staff, and 404s an unknown workspace", async () => {
    const c = await lockedCompany();
    const staff = await person(STAFF);
    const read = (workspaceId: string) =>
      t.app.request(
        `/v1/staff/workspaces/${workspaceId}/free`,
        asUser(staff, "GET"),
      );
    expect(await (await read(c.workspaceId)).json()).toMatchObject({
      free: false,
    });
    await setFree(c.workspaceId, staff, true);
    await setFree(c.workspaceId, staff, true);
    expect(await (await read(c.workspaceId)).json()).toMatchObject({
      free: true,
    });
    expect((await read("no-such-workspace")).status).toBe(404);
    expect((await setFree("no-such-workspace", staff, true)).status).toBe(404);
  });
});
