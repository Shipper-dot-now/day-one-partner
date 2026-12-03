import { money } from "@dop/core";
import { billingCharges } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { fakeStripe } from "@dop/stripe/testing";
import { z } from "@hono/zod-openapi";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  addMember,
  createTestApp,
  createWorkspace,
  signUp,
  type TestApp,
} from "../test/harness.ts";
import { asUser, newProgram, parsed } from "../test/programs.ts";

const Icons = z.object({ icons: z.record(z.string(), z.string().nullable()) });

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({
    ourStripe: fakeStripe(() => ({ status: 200, body: {} }))("sk_test_ours"),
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

/** A new owner with their own workspace. */
async function company(email: string) {
  const cookie = await signUp(t.app, email);
  const workspaceId = await createWorkspace(
    t.app,
    cookie,
    `ws-${crypto.randomUUID()}`,
  );
  return { cookie, workspaceId };
}

const addProgram = (
  c: { cookie: string; workspaceId: string },
  websiteUrl: string,
) =>
  t.app.request(
    `/v1/workspaces/${c.workspaceId}/programs`,
    asUser(c.cookie, "POST", newProgram({ websiteUrl })),
  );

const icons = (cookie: string) =>
  parsed(t.app.request("/v1/me/workspace-icons", asUser(cookie, "GET")), Icons);

describe("GET /v1/me/workspace-icons", () => {
  it("needs a signed-in user", async () => {
    const res = await t.app.request("/v1/me/workspace-icons");
    expect(res.status).toBe(401);
  });

  it("names each workspace by its oldest program's website, without www", async () => {
    const c = await company(`${crypto.randomUUID()}@owner.example`);
    expect((await addProgram(c, "https://www.acme.example/pricing")).ok).toBe(
      true,
    );
    expect((await addProgram(c, "https://later.example")).ok).toBe(true);
    expect(await icons(c.cookie)).toEqual({
      icons: { [c.workspaceId]: "acme.example" },
    });
  });

  it("falls back to the owner's email domain, for every member", async () => {
    const c = await company(`${crypto.randomUUID()}@encharge.example`);
    const teammate = await addMember(t, {
      workspaceId: c.workspaceId,
      email: `${crypto.randomUUID()}@elsewhere.example`,
      role: "admin",
    });
    const expected = { icons: { [c.workspaceId]: "encharge.example" } };
    expect(await icons(c.cookie)).toEqual(expected);
    expect(await icons(teammate)).toEqual(expected);
  });

  it("gives null for an owner on free mail", async () => {
    const c = await company(`${crypto.randomUUID()}@gmail.com`);
    expect(await icons(c.cookie)).toEqual({ icons: { [c.workspaceId]: null } });
  });

  it("still names a workspace that's locked over billing", async () => {
    const c = await company(`${crypto.randomUUID()}@owner.example`);
    await addProgram(c, "https://locked.example");
    await t.deps.db.insert(billingCharges).values({
      workspaceId: c.workspaceId,
      livemode: false,
      month: "2026-10",
      usage: 1_200_000n,
      amount: 4_900n,
      standalone: true,
      createdAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
    });
    const programs = await t.app.request(
      `/v1/workspaces/${c.workspaceId}/programs`,
      asUser(c.cookie, "GET"),
    );
    expect(programs.status).toBe(402);
    expect(await icons(c.cookie)).toEqual({
      icons: { [c.workspaceId]: "locked.example" },
    });
  });

  it("lists only the user's own workspaces", async () => {
    const mine = await company(`${crypto.randomUUID()}@mine.example`);
    const second = await createWorkspace(
      t.app,
      mine.cookie,
      `ws-${crypto.randomUUID()}`,
    );
    const theirs = await company(`${crypto.randomUUID()}@theirs.example`);
    await addProgram(theirs, "https://theirs.example");
    expect(await icons(mine.cookie)).toEqual({
      icons: { [mine.workspaceId]: "mine.example", [second]: "mine.example" },
    });
    expect(await icons(theirs.cookie)).toEqual({
      icons: { [theirs.workspaceId]: "theirs.example" },
    });
  });
});
