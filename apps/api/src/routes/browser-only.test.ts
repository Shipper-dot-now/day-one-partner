import { commissionAdjustments, payoutAccounts } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { BROWSER_ONLY_PROBLEM } from "../auth/bearer.ts";
import { connectWithOAuth } from "../test/agent-oauth.ts";
import { seedCommission } from "../test/commissions.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { newBatch, payoutCompany, setProfile } from "../test/payouts.ts";
import { parsed } from "../test/programs.ts";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({
    // PayPal accepts any credentials it's given.
    providerFetch: () =>
      Promise.resolve(
        Response.json({
          access_token: "t",
          app_id: "APP-1",
          scope: "https://uri.paypal.com/payments/payouts",
        }),
      ),
  });
});
beforeEach(() => resetDatabase(t.databaseUrl));
afterAll(() => t.close());

/**
 * A company owing Ada by PayPal, in a batch, with a commission to adjust,
 * and its owner's API key and agent token.
 */
async function company() {
  const c = await payoutCompany(t);
  await seedCommission(t, {
    workspaceId: c.workspaceId,
    amount: 980n,
    paidDaysAgo: 40,
  });
  await setProfile(t, c.ada);
  const batch = await newBatch(c);
  const recent = await seedCommission(t, {
    workspaceId: c.workspaceId,
    amount: 1_000n,
    paidDaysAgo: 2,
  });
  const { key } = await parsed(
    c.request("/api-keys", "POST", { name: "Agent" }),
    z.object({ key: z.string() }),
  );
  const { client, provider } = await connectWithOAuth(t, {
    cookie: c.owner,
    workspaceId: c.workspaceId,
  });
  await client.close();
  const token = provider.saved?.access_token ?? "";
  const asBearer = (
    credential: string,
    path: string,
    method = "GET",
    body?: unknown,
  ) =>
    t.app.request(`${c.base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${credential}`,
        "Content-Type": "application/json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return {
    ...c,
    batch,
    payoutId: batch.payouts[0]?.id ?? "",
    commissionId: recent.id,
    credentials: { "API key": key, "agent token": token },
    asBearer,
  };
}

type Company = Awaited<ReturnType<typeof company>>;

type Call = [path: string, method: string, body: unknown];

/** Every route that moves money or changes where it's sent from. */
const moneyRoutes = (c: Company): Record<string, Call> => ({
  "connect PayPal": [
    "/automatic-payouts/paypal",
    "PUT",
    { clientId: "client-id", clientSecret: "client-secret" },
  ],
  "set the payout schedule": [
    "/automatic-payouts/schedule",
    "PUT",
    { dayOfMonth: 1 },
  ],
  "send a batch": [
    `/payout-batches/${c.batch.id}/send`,
    "POST",
    { provider: "paypal" },
  ],
  "settle a payout by hand": [
    `/payouts/${c.payoutId}/settle-by-hand`,
    "POST",
    { outcome: "paid" },
  ],
  "adjust a commission": [
    `/commissions/${c.commissionId}/adjustments`,
    "POST",
    {
      id: crypto.randomUUID(),
      amount: { amount: "-250", currency: "USD" },
      reason: "Partial refund agreed by email",
    },
  ],
  "disconnect PayPal": ["/automatic-payouts/paypal", "DELETE", undefined],
});

describe("routes that move money", () => {
  it("refuse API keys and agent tokens, saying to use the dashboard", async () => {
    const c = await company();
    // Connected from the dashboard, so disconnecting has something to end.
    const connected = await c.request("/automatic-payouts/paypal", "PUT", {
      clientId: "client-id",
      clientSecret: "client-secret",
    });
    expect(connected.status).toBe(200);
    for (const [kind, credential] of Object.entries(c.credentials)) {
      for (const [name, [path, method, body]] of Object.entries(
        moneyRoutes(c),
      )) {
        const res = await c.asBearer(credential, path, method, body);
        expect(res.status, `${name} with an ${kind}`).toBe(403);
        expect(await res.json()).toEqual({
          error: "api_key_not_allowed",
          problems: [BROWSER_ONLY_PROBLEM],
        });
      }
    }
    // Nothing happened.
    const [account] = await t.deps.db
      .select({ status: payoutAccounts.status })
      .from(payoutAccounts)
      .where(eq(payoutAccounts.workspaceId, c.workspaceId));
    expect(account?.status).toBe("active");
    expect(
      await t.deps.db
        .select()
        .from(commissionAdjustments)
        .where(eq(commissionAdjustments.commissionId, c.commissionId)),
    ).toEqual([]);
    const status = await c.request("/automatic-payouts");
    expect(await status.json()).toMatchObject({ schedule: null });
  });

  it("work for the owner in the dashboard", async () => {
    const c = await company();
    const expected: Record<string, number> = {
      "connect PayPal": 200,
      "set the payout schedule": 200,
      "send a batch": 200,
      "settle a payout by hand": 204,
      "adjust a commission": 201,
      "disconnect PayPal": 204,
    };
    for (const [name, [path, method, body]] of Object.entries(moneyRoutes(c))) {
      const res = await c.request(path, method, body);
      expect(res.status, name).toBe(expected[name]);
    }
  });

  it("still let keys read, and draft a batch without paying it", async () => {
    const c = await payoutCompany(t);
    await seedCommission(t, {
      workspaceId: c.workspaceId,
      amount: 980n,
      paidDaysAgo: 40,
    });
    await setProfile(t, c.ada);
    const { key } = await parsed(
      c.request("/api-keys", "POST", { name: "Agent" }),
      z.object({ key: z.string() }),
    );
    const call = (path: string, method = "GET") =>
      t.app.request(`${c.base}${path}`, {
        method,
        headers: { Authorization: `Bearer ${key}` },
      });
    expect((await call("/automatic-payouts")).status).toBe(200);
    expect((await call("/payouts/payable")).status).toBe(200);
    expect((await call("/payout-batches", "POST")).status).toBe(201);
    expect((await call("/payout-batches")).status).toBe(200);
  });
});

it("lets an agent do what its consent page says: export, webhooks, marking paid", async () => {
  const c = await company();
  const agent = (path: string, method?: string, body?: unknown) =>
    c.asBearer(c.credentials["agent token"], path, method, body);
  expect((await agent("/exports/affiliates.csv")).status).toBe(200);
  const webhook = { url: "https://hooks.example.com/dop" };
  expect((await agent("/webhooks", "POST", webhook)).status).toBe(201);
  const paid = await agent(`/payout-batches/${c.batch.id}/paid`, "POST", {});
  expect(paid.status).toBe(200);
});
