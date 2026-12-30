import { companyPayoutDetails, managedPayoutTaxForms, payouts } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { z } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seedCommission } from "../test/commissions.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { fakeManagedPayouts, w9 } from "../test/managed-payouts.ts";
import {
  newBatch,
  type PayoutCompany,
  payable,
  payoutCompany,
  setProfile,
} from "../test/payouts.ts";
import { asUser, parsed } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({ managedPayouts: fakeManagedPayouts });
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

const me = (cookie: string, path: string, method = "GET", body?: unknown) =>
  t.app.request(`/v1/me/managed-payouts${path}`, asUser(cookie, method, body));

/** Turns managed payouts on for the company, as after the payment page. */
async function turnOn(c: PayoutCompany) {
  const setup = await c.request("/managed-payouts/setup", "POST");
  expect(await setup.json()).toEqual({
    url: `https://pay.test/setup/${c.workspaceId}`,
  });
  const finished = await c.request("/managed-payouts/finish", "POST", {
    sessionId: "cs_1",
  });
  expect(finished.status).toBe(200);
}

/** Ada sets up her bank account and signs a W-9. */
async function adaReady(c: PayoutCompany) {
  expect(
    (await me(c.ada, "/onboarding", "POST", { country: "US" })).status,
  ).toBe(200);
  expect((await me(c.ada, "/tax-form", "POST", w9)).status).toBe(200);
}

describe("managed payouts, the company's side", () => {
  it("are off until the company saves a payment method", async () => {
    const c = await payoutCompany(t);
    const before = await (await c.request("/managed-payouts")).json();
    expect(before).toMatchObject({
      available: true,
      account: null,
      terms: { feeBasisPoints: 300, currencies: ["USD"] },
    });
    const declined = await c.request("/managed-payouts/finish", "POST", {
      sessionId: "declined",
    });
    expect(declined.status).toBe(409);
    expect(await declined.json()).toEqual({
      error: "setup_failed",
      problems: ["Your card was declined."],
    });
    await turnOn(c);
    const after = await (await c.request("/managed-payouts")).json();
    expect(after).toMatchObject({
      account: { status: "active", accountName: "Visa ending 4242" },
    });
  });

  it("can't be turned on with an API key", async () => {
    const c = await payoutCompany(t);
    const { key } = await parsed(
      c.request("/api-keys", "POST", { name: "Agent" }),
      z.object({ key: z.string() }),
    );
    const call = (path: string, method: string) =>
      t.app.request(`${c.base}${path}`, {
        method,
        headers: { Authorization: `Bearer ${key}` },
      });
    expect((await call("/managed-payouts/setup", "POST")).status).toBe(403);
    expect((await call("/managed-payouts", "DELETE")).status).toBe(403);
    expect((await call("/managed-payouts", "GET")).status).toBe(200);
  });

  it("pay a ready promoter through the service, with the fee quoted", async () => {
    const c = await payoutCompany(t);
    await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 2500n,
      paidDaysAgo: 40,
    });
    await turnOn(c);
    // No PayPal or Wise details and no managed setup: not payable.
    expect((await payable(c))[0]).toMatchObject({
      managed: false,
      profile: null,
    });
    await adaReady(c);
    expect((await payable(c))[0]).toMatchObject({ managed: true });

    const batch = await newBatch(c);
    expect(batch.payouts[0]).toMatchObject({
      method: "managed",
      recipientName: "Ada Lovelace",
    });
    const quote = await c.request(`/payout-batches/${batch.id}/managed-quote`);
    expect(await quote.json()).toEqual({
      quote: [
        {
          amount: { amount: "2500", currency: "USD" },
          fee: { amount: "100", currency: "USD" },
          total: { amount: "2600", currency: "USD" },
        },
      ],
    });
    // Paid only by sending it through the service, never by hand.
    const byHand = await c.request(
      `/payout-batches/${batch.id}/paid`,
      "POST",
      {},
    );
    expect(await byHand.json()).toEqual({ paid: 0 });
    const sent = await c.request(`/payout-batches/${batch.id}/send`, "POST", {
      provider: "managed",
    });
    expect(await sent.json()).toEqual({ queued: 1 });
    const payoutId = batch.payouts[0]?.id ?? "";
    const [row] = await t.deps.db
      .select()
      .from(payouts)
      .where(eq(payouts.id, payoutId));
    expect(row).toMatchObject({ sentVia: "managed" });

    // Only the service settles it, and it can't be turned off meanwhile.
    const settle = await c.request(
      `/payouts/${payoutId}/settle-by-hand`,
      "POST",
      { outcome: "not_sent" },
    );
    expect(settle.status).toBe(409);
    expect(await settle.json()).toMatchObject({ error: "payout_managed" });
    const off = await c.request("/managed-payouts", "DELETE");
    expect(off.status).toBe(409);
    expect(await off.json()).toEqual({ error: "managed_payouts_sending" });
  });

  it("leave promoters on PayPal when off, or when the currency isn't paid", async () => {
    const c = await payoutCompany(t);
    await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 2500n,
      paidDaysAgo: 40,
    });
    await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 900n,
      paidDaysAgo: 40,
      currency: "EUR",
    });
    await setProfile(t, c.ada);
    await adaReady(c);
    // Not turned on: PayPal for both.
    expect((await payable(c)).map((row) => row.managed)).toEqual([
      false,
      false,
    ]);
    await turnOn(c);
    const rows = await payable(c);
    const byCurrency = new Map(rows.map((row) => [row.due.currency, row]));
    expect(byCurrency.get("USD")?.managed).toBe(true);
    expect(byCurrency.get("EUR")?.managed).toBe(false);
    const batch = await newBatch(c);
    expect(
      batch.payouts.map((p) => [p.amount.currency, p.method]).sort(),
    ).toEqual([
      ["EUR", "paypal"],
      ["USD", "managed"],
    ]);
    // Off again: nothing is being sent, so it's allowed.
    expect((await c.request("/managed-payouts", "DELETE")).status).toBe(204);
    expect(await (await c.request("/managed-payouts")).json()).toMatchObject({
      account: { status: "revoked" },
    });
  });

  it("need the promoter's tax form on file and unexpired, and their consent", async () => {
    const c = await payoutCompany(t);
    await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 2500n,
      paidDaysAgo: 40,
    });
    await turnOn(c);
    await adaReady(c);
    await t.deps.db
      .update(managedPayoutTaxForms)
      .set({ expiresAt: new Date(Date.now() - 1000) });
    expect((await payable(c))[0]?.managed).toBe(false);
    await t.deps.db.update(managedPayoutTaxForms).set({ expiresAt: null });
    expect((await payable(c))[0]?.managed).toBe(true);
    // Imported by the company, never shared by the promoter.
    await t.deps.db
      .update(companyPayoutDetails)
      .set({ sharedAt: null })
      .where(eq(companyPayoutDetails.workspaceId, c.workspaceId));
    expect((await payable(c))[0]?.managed).toBe(false);
  });
});

describe("managed payouts, the promoter's side", () => {
  it("set up a bank account, then sign a tax form", async () => {
    const c = await payoutCompany(t);
    expect(await (await me(c.ada, "")).json()).toMatchObject({
      available: true,
      status: "none",
      ready: false,
      countries: ["US", "GB", "DE"],
    });
    const far = await me(c.ada, "/onboarding", "POST", { country: "KP" });
    expect(far.status).toBe(409);
    expect(await far.json()).toEqual({ error: "country_not_supported" });
    const onboard = await me(c.ada, "/onboarding", "POST", { country: "US" });
    expect(await onboard.json()).toEqual({
      url: expect.stringMatching(/^https:\/\/pay\.test\//),
    });

    const missing = await me(c.ada, "/tax-form", "POST", {
      ...w9,
      taxId: null,
    });
    expect(missing.status).toBe(422);
    expect(await missing.json()).toEqual({
      error: "invalid_tax_form",
      problems: ["Enter your SSN or EIN."],
    });
    const uncertified = await me(c.ada, "/tax-form", "POST", {
      ...w9,
      certified: false,
    });
    expect(uncertified.status).toBe(400);
    const signed = await me(c.ada, "/tax-form", "POST", w9);
    expect(await signed.json()).toMatchObject({
      status: "active",
      ready: true,
      taxForm: { formType: "W-9", taxIdLast4: "6789" },
    });
  });
});

describe("where managed payouts aren't offered", () => {
  let off: TestApp;
  beforeAll(async () => {
    off = await createTestApp();
  });
  afterAll(() => off.close());

  it("say so, and refuse to set up or send", async () => {
    const c = await payoutCompany(off);
    expect(await (await c.request("/managed-payouts")).json()).toEqual({
      available: false,
      terms: null,
      account: null,
    });
    expect((await c.request("/managed-payouts/setup", "POST")).status).toBe(
      503,
    );
    await seedCommission(off, {
      workspaceId: c.workspaceId,
      amount: 980n,
      paidDaysAgo: 40,
    });
    await setProfile(off, c.ada);
    const batch = await newBatch(c);
    const send = await c.request(`/payout-batches/${batch.id}/send`, "POST", {
      provider: "managed",
    });
    expect(send.status).toBe(503);
    const status = await off.app.request(
      "/v1/me/managed-payouts",
      asUser(c.ada, "GET"),
    );
    expect(await status.json()).toMatchObject({
      available: false,
      status: "none",
    });
    const onboard = await off.app.request(
      "/v1/me/managed-payouts/onboarding",
      asUser(c.ada, "POST", { country: "US" }),
    );
    expect(onboard.status).toBe(503);
  });
});
