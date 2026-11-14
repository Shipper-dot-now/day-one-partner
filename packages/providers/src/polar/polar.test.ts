import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ProviderAuthError } from "../http.ts";
import { createPolarClient } from "./client.ts";
import {
  readPolarDispute,
  readPolarPayment,
  readPolarRefund,
} from "./payloads.ts";
import { verifyPolarSignature } from "./signature.ts";

describe("verifyPolarSignature", () => {
  const key = Buffer.alloc(32, 7);
  const secret = `whsec_${key.toString("base64")}`;
  const body = '{"type":"order.paid"}';
  const now = new Date("2026-11-09T12:00:00Z");
  const timestamp = String(Math.floor(now.getTime() / 1000));
  const signature = `v1,${createHmac("sha256", key)
    .update(`msg_1.${timestamp}.${body}`)
    .digest("base64")}`;

  it("accepts a Standard Webhooks signature and refuses a changed body", async () => {
    const headers = { id: "msg_1", timestamp, signature };
    await expect(
      verifyPolarSignature({ secret, headers, body, now }),
    ).resolves.toBe(true);
    await expect(
      verifyPolarSignature({ secret, headers, body: `${body} `, now }),
    ).resolves.toBe(false);
    await expect(
      verifyPolarSignature({
        secret,
        headers: { ...headers, signature: undefined },
        body,
        now,
      }),
    ).resolves.toBe(false);
  });
});

const order = {
  id: "order-1",
  paid: true,
  status: "paid",
  created_at: "2026-11-01T10:00:00Z",
  customer_id: "customer-1",
  subscription_id: null,
  currency: "USD",
  net_amount: 9000,
  tax_amount: 1800,
  total_amount: 10800,
  metadata: { reference_id: "click-1" },
  customer: { email: "buyer@example.com", metadata: {} },
};

describe("readPolarPayment", () => {
  it("reads a paid order: net of tax, referral from the checkout link", () => {
    expect(readPolarPayment(order)).toEqual({
      orderId: "order-1",
      customerId: "customer-1",
      customerEmail: "buyer@example.com",
      subscriptionId: null,
      referral: "click-1",
      currency: "USD",
      paid: 10800n,
      total: 10800n,
      totalExcludingTax: 9000n,
      paidAt: new Date("2026-11-01T10:00:00Z"),
    });
  });

  it("prefers our own metadata key, then the customer's", () => {
    expect(
      readPolarPayment({
        ...order,
        metadata: { dop_referral: "ours", reference_id: "theirs" },
      })?.referral,
    ).toBe("ours");
    expect(
      readPolarPayment({
        ...order,
        metadata: {},
        customer: { email: null, metadata: { dop_referral: "kept" } },
      })?.referral,
    ).toBe("kept");
  });

  it("ignores free and unpaid orders", () => {
    expect(readPolarPayment({ ...order, total_amount: 0 })).toBeNull();
    expect(
      readPolarPayment({ ...order, paid: false, status: "pending" }),
    ).toBeNull();
  });
});

describe("Polar refunds and disputes", () => {
  const refund = {
    id: "refund-1",
    status: "succeeded",
    order_id: "order-1",
    amount: 4500,
    tax_amount: 900,
    currency: "USD",
    dispute: null,
  };

  it("takes back succeeded refunds, tax included", () => {
    expect(readPolarRefund(refund)).toEqual({
      objectId: "refund-1",
      orderId: "order-1",
      kind: "refund",
      move: "take",
      amount: 5400n,
      currency: "USD",
    });
    expect(readPolarRefund({ ...refund, status: "pending" })).toBeNull();
  });

  it("leaves refunds made for a dispute to the dispute", () => {
    expect(readPolarRefund({ ...refund, dispute: { id: "d-1" } })).toBeNull();
    const dispute = { ...refund, id: "dispute-1", status: "lost" };
    expect(readPolarDispute(dispute)).toMatchObject({
      kind: "dispute",
      move: "take",
      amount: 5400n,
    });
    expect(readPolarDispute({ ...dispute, status: "won" })).toMatchObject({
      move: "restore",
    });
    expect(readPolarDispute({ ...dispute, status: "under_review" })).toBe(null);
  });
});

describe("Polar client", () => {
  it("uses the sandbox site in test mode, with the pinned version", async () => {
    const calls: Request[] = [];
    const client = createPolarClient({
      token: "polar_oat_x",
      livemode: false,
      fetch: (input, init) => {
        calls.push(new Request(input, init));
        return Promise.resolve(
          Response.json({ items: [{ id: "org-1", name: "Acme" }] }),
        );
      },
    });
    await expect(client.organization()).resolves.toEqual({
      id: "org-1",
      name: "Acme",
    });
    expect(calls[0]?.url).toBe(
      "https://sandbox-api.polar.sh/v1/organizations/",
    );
    expect(calls[0]?.headers.get("polar-version")).toBe("2026-10");
  });

  it("turns a refused token into an auth error", async () => {
    const client = createPolarClient({
      token: "polar_oat_x",
      livemode: true,
      fetch: () => Promise.resolve(new Response("{}", { status: 401 })),
    });
    await expect(client.organization()).rejects.toBeInstanceOf(
      ProviderAuthError,
    );
  });

  it("verifies endpoints made before Standard Webhooks with the same verifier", async () => {
    const client = createPolarClient({
      token: "polar_oat_x",
      livemode: true,
      fetch: () =>
        Promise.resolve(
          Response.json({
            id: "endpoint-1",
            secret: "whsec_legacy",
            uses_standard_webhook_signature: false,
          }),
        ),
    });
    const { secret } = await client.createWebhook("https://example.com/hook");
    expect(secret).toBe(
      `whsec_${Buffer.from("whsec_legacy").toString("base64")}`,
    );
  });
});
