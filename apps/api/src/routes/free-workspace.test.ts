import { money } from "@dop/core";
import { billingCharges, earlierWorkspaces, freeWorkspaces } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BillingJson } from "../billing/json.ts";
import { commissionCompany } from "../test/commission-company.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser, parsed } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({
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

const DAY_MS = 24 * 60 * 60 * 1000;

describe("a free workspace", () => {
  it("answers normally while it owes a fee, and shows as free", async () => {
    const c = await commissionCompany(t);
    // From before a card was asked for: only owing locks it.
    await t.deps.db
      .insert(earlierWorkspaces)
      .values({ workspaceId: c.workspaceId });
    const due = new Date(Date.now() - 8 * DAY_MS);
    // October's fee, owed for 8 days with no card: locked.
    await t.deps.db.insert(billingCharges).values({
      workspaceId: c.workspaceId,
      livemode: false,
      month: "2026-10",
      usage: 1_200_000n,
      amount: 4_900n,
      standalone: true,
      noticedAt: due,
      chargeFrom: due,
    });
    const get = (path: string) =>
      t.app.request(`${c.base}${path}`, asUser(c.cookie, "GET"));
    expect((await get("/programs")).status).toBe(402);

    await t.deps.db
      .insert(freeWorkspaces)
      .values({ workspaceId: c.workspaceId });
    expect((await get("/programs")).status).toBe(200);
    expect(await parsed(get("/billing"), BillingJson)).toMatchObject({
      enabled: false,
      free: true,
      plan: null,
      standing: null,
    });

    // Deleting the row bills it again, owed fee included.
    await t.deps.db
      .delete(freeWorkspaces)
      .where(eq(freeWorkspaces.workspaceId, c.workspaceId));
    expect((await get("/programs")).status).toBe(402);
  });
});
