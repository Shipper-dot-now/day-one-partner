import { money } from "@dop/core";
import { billingCheckouts, workspaceBilling } from "@dop/db";
import { resetDatabase } from "@dop/db/testing";
import { type FakeRequest, fakeStripe } from "@dop/stripe/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BillingJson } from "../billing/json.ts";
import { commissionCompany } from "../test/commission-company.ts";
import { createTestApp, type TestApp } from "../test/harness.ts";
import { asUser, parsed } from "../test/programs.ts";

const requests: FakeRequest[] = [];
/** The billing country on the card, as Stripe has it after Checkout. */
let cardCountry = "FR";
let finishedFor = "";

const ourStripe = fakeStripe((request) => {
  requests.push(request);
  const { method, path } = request;
  const subscription = { id: "sub_1", customer: "cus_ours", status: "active" };
  if (path.startsWith("/v1/customers"))
    return { status: 200, body: { id: "cus_ours", object: "customer" } };
  if (method === "GET" && path.startsWith("/v1/checkout/sessions/"))
    return {
      status: 200,
      body: {
        id: "cs_test_1",
        mode: "subscription",
        status: "complete",
        customer: "cus_ours",
        client_reference_id: finishedFor,
        subscription,
      },
    };
  if (path === "/v1/subscriptions/sub_1")
    return {
      status: 200,
      body: {
        ...subscription,
        customer: { id: "cus_ours", address: { country: "FR" } },
        default_payment_method: {
          id: "pm_1",
          billing_details: { address: { country: cardCountry } },
          // Issued in the Emirates: never a reason to refuse.
          card: { country: "AE" },
        },
      },
    };
  return {
    status: 200,
    body: { id: "cs_test_1", url: "https://checkout.stripe.test/cs_1" },
  };
})("sk_test_ours");

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp({
    ourStripe,
    billing: {
      defaults: {
        priceId: "price_zero",
        plan: {
          model: "monthly_fee",
          freeUpTo: money(1_000_000n, "USD"),
          fee: money(4_900n, "USD"),
        },
        basis: "mrr",
      },
      webhookSecret: "whsec_billing_test",
    },
  });
});
beforeEach(async () => {
  requests.length = 0;
  cardCountry = "FR";
  await resetDatabase(t.databaseUrl);
});
afterAll(() => t.close());

/** A new company whose owner is visiting from `ipCountry`. */
async function company(ipCountry?: string) {
  const c = await commissionCompany(t);
  finishedFor = c.workspaceId;
  const send = (path: string, init: RequestInit) => {
    const request = new Request(`http://api.test${c.base}${path}`, init);
    // As Cloudflare attaches it, outside anything the caller sent.
    Object.defineProperty(request, "cf", { value: { country: ipCountry } });
    return t.app.request(request);
  };
  return {
    ...c,
    send,
    checkout: (country?: string, headers: Record<string, string> = {}) => {
      const init = asUser(c.cookie, "POST", country && { country });
      return send("/billing/checkout", {
        ...init,
        headers: { ...init.headers, ...headers },
      });
    },
    confirm: () =>
      send(
        "/billing/checkout/confirm",
        asUser(c.cookie, "POST", { sessionId: "cs_test_1" }),
      ),
    status: () =>
      parsed(send("/billing", asUser(c.cookie, "GET")), BillingJson),
    row: async () =>
      (
        await t.deps.db
          .select()
          .from(workspaceBilling)
          .where(eq(workspaceBilling.workspaceId, c.workspaceId))
      )[0],
    recorded: () =>
      t.deps.db
        .select()
        .from(billingCheckouts)
        .where(eq(billingCheckouts.workspaceId, c.workspaceId)),
  };
}

const UNAVAILABLE = { error: "country_unavailable" };

describe("starting checkout", () => {
  it.each([
    ["the visitor's IP is in the UAE", "AE", "FR"],
    ["the billing address is in the UAE", "FR", "AE"],
    ["the IP is unknown and the billing address in the UAE", "XX", "AE"],
  ])("is refused before Stripe hears of it when %s", async (_, ip, billing) => {
    const c = await company(ip);
    const response = await c.checkout(billing);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual(UNAVAILABLE);
    expect(requests).toEqual([]);
    expect(await c.row()).toBeUndefined();
    expect(await c.recorded()).toMatchObject([
      {
        ipCountry: ip === "XX" ? null : ip,
        billingCountry: billing,
        refused: true,
      },
    ]);
  });

  it("can't be talked round with headers", async () => {
    const c = await company("AE");
    const forged = await c.checkout("FR", {
      "cf-ipcountry": "FR",
      "x-vercel-ip-country": "FR",
      cf: '{"country":"FR"}',
    });
    expect(forged.status).toBe(403);
  });

  it("goes ahead from elsewhere, and records both countries", async () => {
    const c = await company("RO");
    expect((await c.status()).visitorCountry).toBe("RO");
    expect((await c.checkout("FR")).status).toBe(200);
    expect(await c.recorded()).toMatchObject([
      { ipCountry: "RO", billingCountry: "FR", refused: false },
    ]);
    const customer = requests.find((r) => r.path === "/v1/customers");
    expect(customer?.body.get("address[country]")).toBe("FR");
    expect((await c.row())?.billingCountry).toBe("FR");
  });

  it("needs a real billing country", async () => {
    const c = await company("FR");
    for (const country of [undefined, "ZZ", "fr", "France"]) {
      expect((await c.checkout(country)).status).toBe(400);
    }
    expect(requests).toEqual([]);
  });
});

describe("coming back from Stripe", () => {
  it("takes a card issued in the UAE with a billing address elsewhere", async () => {
    const c = await company("FR");
    await c.checkout("FR");
    expect((await c.confirm()).status).toBe(200);
    expect((await c.status()).standing).toBeNull();
  });

  it("refuses a country changed to the UAE there, cancels, and asks for a card again", async () => {
    const c = await company("FR");
    await c.checkout("FR");
    cardCountry = "AE";
    const response = await c.confirm();
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual(UNAVAILABLE);
    const cancelled = requests.find((r) => r.method === "DELETE");
    expect(cancelled?.path).toBe("/v1/subscriptions/sub_1");
    expect(cancelled?.body.get("invoice_now")).not.toBe("true");
    expect((await c.status()).standing?.problem).toBe("card_required");
    expect((await c.send("/programs", asUser(c.cookie, "GET"))).status).toBe(
      402,
    );

    // With a billing address we can bill, it opens.
    cardCountry = "FR";
    expect((await c.checkout("FR")).status).toBe(200);
    expect((await c.confirm()).status).toBe(200);
    expect((await c.status()).standing).toBeNull();
  });

  it("leaves a card from before we asked alone", async () => {
    const c = await company("AE");
    await t.deps.db.insert(workspaceBilling).values({
      workspaceId: c.workspaceId,
      livemode: false,
      stripeCustomerId: "cus_ours",
      stripeSubscriptionId: "sub_1",
      subscriptionStatus: "active",
    });
    cardCountry = "AE";
    expect((await c.confirm()).status).toBe(200);
    expect((await c.status()).standing).toBeNull();
    expect(requests.some((r) => r.method === "DELETE")).toBe(false);
  });
});
