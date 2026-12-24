import { ledgerEntries, payoutAccounts, payouts, queueJobs } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { automaticPayoutsOffered } from "@dop/payouts";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seedCommission } from "../test/commissions.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import {
  newBatch,
  type PayoutCompany,
  payoutCompany,
  setProfile,
} from "../test/payouts.ts";

/** What the fake PayPal answers to the token request; tests change it. */
let token: { status: number; scope?: string };

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({
    providerFetch: (input) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      if (url.pathname !== "/v1/oauth2/token")
        return Promise.reject(new Error(`unexpected ${url.pathname}`));
      return Promise.resolve(
        token.status === 200
          ? Response.json({
              access_token: "t",
              app_id: "APP-1",
              ...(token.scope === undefined ? {} : { scope: token.scope }),
            })
          : new Response("{}", { status: token.status }),
      );
    },
  });
});
beforeEach(async () => {
  token = { status: 200, scope: "https://uri.paypal.com/payments/payouts" };
  await resetDatabase(t.databaseUrl);
});
afterAll(() => t.close());

const connect = (c: PayoutCompany) =>
  c.request("/automatic-payouts/paypal", "PUT", {
    clientId: "client-id",
    clientSecret: "client-secret",
  });

/** A company owing Ada 9.80 USD by PayPal, in a batch. */
async function owedBatch(c: PayoutCompany) {
  await seedCommission(t, {
    workspaceId: c.workspaceId,
    amount: 980n,
    paidDaysAgo: 40,
  });
  await setProfile(t, c.ada);
  return newBatch(c);
}

describe("connecting PayPal", () => {
  it("stores the app's credentials encrypted and shows it connected", async () => {
    const c = await payoutCompany(t);
    const res = await connect(c);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      provider: "paypal",
      accountId: "APP-1",
      status: "active",
      livemode: false,
    });
    const [row] = await t.deps.db.select().from(payoutAccounts);
    expect(row?.credentialsCiphertext).not.toContain("client-secret");
    expect(
      JSON.parse(t.cipher.decrypt(row?.credentialsCiphertext ?? "")),
    ).toEqual({
      clientId: "client-id",
      clientSecret: "client-secret",
    });
    const status = await c.request("/automatic-payouts");
    expect(await status.json()).toMatchObject({
      paypal: {
        account: { status: "active" },
        createAppUrl:
          "https://developer.paypal.com/dashboard/applications/sandbox",
      },
      schedule: null,
    });
  });

  it("refuses credentials PayPal refuses, and an app without Payouts", async () => {
    const c = await payoutCompany(t);
    token = { status: 401 };
    expect(await (await connect(c)).json()).toEqual({
      error: "credentials_refused",
    });
    token = { status: 200, scope: "openid" };
    expect(await (await connect(c)).json()).toEqual({
      error: "payouts_not_enabled",
    });
    expect(await t.deps.db.select().from(payoutAccounts)).toEqual([]);
  });
});

describe("where automatic payouts aren't offered", () => {
  it("is everywhere for now: no setting turns them on", () => {
    expect(automaticPayoutsOffered("on")).toBe(false);
    expect(automaticPayoutsOffered("off")).toBe(false);
  });

  it("says so, and connects and schedules nothing", async () => {
    const off = await createTestApp({ automaticPayouts: false });
    try {
      const c = await payoutCompany(off);
      const status = await c.request("/automatic-payouts", "GET");
      expect(await status.json()).toMatchObject({
        available: false,
        paypal: { account: null },
        schedule: null,
      });
      expect((await connect(c)).status).toBe(503);
      const scheduled = await c.request("/automatic-payouts/schedule", "PUT", {
        dayOfMonth: 5,
      });
      expect(scheduled.status).toBe(503);
      expect(await off.deps.db.select().from(payoutAccounts)).toEqual([]);
      const batch = await owedBatch(c);
      const send = await c.request(`/payout-batches/${batch.id}/send`, "POST", {
        provider: "paypal",
      });
      expect(send.status).toBe(503);
    } finally {
      await off.close();
    }
  });
});

describe("sending a batch", () => {
  it("queues the batch's PayPal payouts, which then can't be paid or cancelled by hand", async () => {
    const c = await payoutCompany(t);
    const batch = await owedBatch(c);
    const payoutId = batch.payouts[0]?.id ?? "";

    expect(
      (
        await c.request(`/payout-batches/${batch.id}/send`, "POST", {
          provider: "paypal",
        })
      ).status,
    ).toBe(409);
    await connect(c);
    const send = await c.request(`/payout-batches/${batch.id}/send`, "POST", {
      provider: "paypal",
    });
    expect(await send.json()).toEqual({ queued: 1 });
    const jobs = await t.deps.db
      .select()
      .from(queueJobs)
      .where(eq(queueJobs.name, "payout-send"));
    expect(jobs.map((j) => j.data)).toEqual([
      { batchId: batch.id, provider: "paypal" },
    ]);

    // Sending twice queues nothing more.
    expect(
      (
        await c.request(`/payout-batches/${batch.id}/send`, "POST", {
          provider: "paypal",
        })
      ).status,
    ).toBe(409);
    const cancel = await c.request(`/payouts/${payoutId}/cancel`, "POST");
    expect(await cancel.json()).toEqual({ error: "payout_being_sent" });
    const paid = await c.request(
      `/payout-batches/${batch.id}/paid`,
      "POST",
      {},
    );
    expect(await paid.json()).toEqual({ paid: 0 });
    const file = await c.request(
      `/payout-batches/${batch.id}/files/paypal?currency=USD`,
    );
    expect(file.status).toBe(404);
  });
});

describe("settling a payout being sent by hand", () => {
  it("is the only way out, after checking PayPal; returns stay PayPal's", async () => {
    const c = await payoutCompany(t);
    const batch = await owedBatch(c);
    const payoutId = batch.payouts[0]?.id ?? "";
    await connect(c);
    await c.request(`/payout-batches/${batch.id}/send`, "POST", {
      provider: "paypal",
    });

    const settled = await c.request(
      `/payouts/${payoutId}/settle-by-hand`,
      "POST",
      {
        outcome: "paid",
      },
    );
    expect(settled.status).toBe(204);
    const entries = await t.deps.db
      .select({ kind: ledgerEntries.kind, amount: ledgerEntries.amount })
      .from(ledgerEntries)
      .where(eq(ledgerEntries.payoutId, payoutId));
    expect(entries).toEqual([{ kind: "payout", amount: -980n }]);
    // Sent through PayPal: only PayPal says it came back.
    const returned = await c.request(`/payouts/${payoutId}/returned`, "POST");
    expect(await returned.json()).toEqual({
      error: "payout_sent_with_provider",
    });
    const again = await c.request(
      `/payouts/${payoutId}/settle-by-hand`,
      "POST",
      {
        outcome: "not_sent",
      },
    );
    expect(again.status).toBe(409);
  });
});

describe("recording a payout PayPal may have as not sent", () => {
  it("waits for PayPal while the same connection can still settle it", async () => {
    const c = await payoutCompany(t);
    const batch = await owedBatch(c);
    const payoutId = batch.payouts[0]?.id ?? "";
    await connect(c);
    await c.request(`/payout-batches/${batch.id}/send`, "POST", {
      provider: "paypal",
    });
    // Handed to PayPal, and its answer never stored.
    await t.deps.db
      .update(payouts)
      .set({ providerStatus: "SUBMITTED" })
      .where(eq(payouts.id, payoutId));
    const notSent = () =>
      c.request(`/payouts/${payoutId}/settle-by-hand`, "POST", {
        outcome: "not_sent",
      });

    const refused = await notSent();
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({
      error: "payout_may_be_sent",
      problems: [expect.stringContaining("PayPal may already have")],
    });

    // Disconnected: only the owner can tell now, after checking PayPal.
    expect(
      (await c.request("/automatic-payouts/paypal", "DELETE")).status,
    ).toBe(204);
    expect((await notSent()).status).toBe(204);
  });
});

describe("the monthly schedule", () => {
  it("is off until set, and starts next month when its day has passed", async () => {
    const c = await payoutCompany(t);
    const day = new Date().getUTCDate();
    const past = Math.min(day, 28);
    const res = await c.request("/automatic-payouts/schedule", "PUT", {
      dayOfMonth: past,
    });
    const { schedule } = (await res.json()) as {
      schedule: { dayOfMonth: number; nextRunOn: string };
    };
    expect(schedule.dayOfMonth).toBe(past);
    expect(Date.parse(schedule.nextRunOn)).toBeGreaterThan(Date.now());

    const off = await c.request("/automatic-payouts/schedule", "PUT", {
      dayOfMonth: null,
    });
    expect(await off.json()).toMatchObject({ schedule: null });
  });
});
