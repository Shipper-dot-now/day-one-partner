import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createPaddleClient, paddleKeyMode } from "./client.ts";
import { readPaddleAdjustment, readPaddlePayment } from "./payloads.ts";
import { verifyPaddleSignature } from "./signature.ts";

const LIVE_KEY = `pdl_live_apikey_${"a".repeat(26)}_${"B".repeat(22)}_c1D`;
const SANDBOX_KEY = LIVE_KEY.replace("live", "sdbx");

describe("verifyPaddleSignature", () => {
  const secret = "pdl_ntfset_secret";
  const body = '{"event_id":"evt_1"}';
  const now = new Date("2026-11-09T12:00:00Z");
  const ts = Math.floor(now.getTime() / 1000);
  const h1 = createHmac("sha256", secret).update(`${ts}:${body}`).digest("hex");

  it("accepts Paddle's signature, among several while a secret rotates", async () => {
    await expect(
      verifyPaddleSignature({ secret, header: `ts=${ts};h1=${h1}`, body, now }),
    ).resolves.toBe(true);
    await expect(
      verifyPaddleSignature({
        secret,
        header: `ts=${ts};h1=${"0".repeat(64)};h1=${h1}`,
        body,
        now,
      }),
    ).resolves.toBe(true);
  });

  it("refuses a changed body, another secret, or an old timestamp", async () => {
    const header = `ts=${ts};h1=${h1}`;
    await expect(
      verifyPaddleSignature({ secret, header, body: `${body} `, now }),
    ).resolves.toBe(false);
    await expect(
      verifyPaddleSignature({ secret: "other", header, body, now }),
    ).resolves.toBe(false);
    await expect(
      verifyPaddleSignature({
        secret,
        header,
        body,
        now: new Date(now.getTime() + 301_000),
      }),
    ).resolves.toBe(false);
    await expect(
      verifyPaddleSignature({ secret, header: "h1=abc", body, now }),
    ).resolves.toBe(false);
  });
});

const transaction = {
  id: "txn_1",
  status: "completed",
  customer_id: "ctm_1",
  subscription_id: "sub_1",
  custom_data: { dop_referral: "click-1" },
  billed_at: "2026-11-01T10:00:00Z",
  created_at: "2026-11-01T09:59:00Z",
  details: {
    totals: {
      total: "12000",
      tax: "2000",
      grand_total: "12000",
      currency_code: "EUR",
    },
  },
  payments: [{ status: "captured", captured_at: "2026-11-01T10:00:05Z" }],
};

describe("readPaddlePayment", () => {
  it("reads a completed transaction: tax out, referral from custom data", () => {
    expect(readPaddlePayment(transaction)).toEqual({
      transactionId: "txn_1",
      customerId: "ctm_1",
      subscriptionId: "sub_1",
      referral: "click-1",
      currency: "EUR",
      paid: 12000n,
      total: 12000n,
      totalExcludingTax: 10000n,
      paidAt: new Date("2026-11-01T10:00:05Z"),
    });
  });

  it("counts only what was charged after the customer's credit", () => {
    const credited = {
      ...transaction,
      details: {
        totals: { ...transaction.details.totals, grand_total: "6000" },
      },
    };
    expect(readPaddlePayment(credited)?.paid).toBe(6000n);
  });

  it("ignores transactions that took no money or aren't completed", () => {
    expect(readPaddlePayment({ ...transaction, status: "billed" })).toBeNull();
    expect(
      readPaddlePayment({
        ...transaction,
        details: {
          totals: { ...transaction.details.totals, total: "-500" },
        },
      }),
    ).toBeNull();
    expect(readPaddlePayment({ ...transaction, customer_id: null })).toBeNull();
    expect(readPaddlePayment({ nonsense: true })).toBeNull();
  });
});

describe("readPaddleAdjustment", () => {
  const adjustment = {
    id: "adj_1",
    action: "refund",
    status: "approved",
    transaction_id: "txn_1",
    totals: { total: "6000", currency_code: "EUR" },
  };

  it("takes back approved refunds and chargebacks, and restores reversed ones", () => {
    expect(readPaddleAdjustment(adjustment)).toMatchObject({
      kind: "refund",
      move: "take",
      amount: 6000n,
      currency: "EUR",
    });
    expect(
      readPaddleAdjustment({ ...adjustment, action: "chargeback" }),
    ).toMatchObject({ kind: "dispute", move: "take" });
    expect(
      readPaddleAdjustment({
        ...adjustment,
        action: "chargeback",
        status: "reversed",
      }),
    ).toMatchObject({ kind: "dispute", move: "restore" });
    expect(
      readPaddleAdjustment({ ...adjustment, action: "chargeback_reverse" }),
    ).toMatchObject({ kind: "dispute", move: "reverse_dispute" });
  });

  it("waits for Paddle to approve a refund, and leaves credits alone", () => {
    expect(
      readPaddleAdjustment({ ...adjustment, status: "pending_approval" }),
    ).toBeNull();
    expect(
      readPaddleAdjustment({ ...adjustment, status: "rejected" }),
    ).toBeNull();
    expect(
      readPaddleAdjustment({ ...adjustment, action: "credit" }),
    ).toBeNull();
  });
});

describe("Paddle client", () => {
  it("tells live keys from sandbox ones and refuses old-style keys", () => {
    expect(paddleKeyMode(LIVE_KEY)).toBe("live");
    expect(paddleKeyMode(SANDBOX_KEY)).toBe("sandbox");
    expect(paddleKeyMode("a".repeat(50))).toBeNull();
  });

  it("calls the key's environment with the pinned version", async () => {
    const calls: Request[] = [];
    const client = createPaddleClient({
      apiKey: SANDBOX_KEY,
      fetch: (input, init) => {
        calls.push(new Request(input, init));
        return Promise.resolve(
          Response.json({
            data: {
              api: { environment: "sandbox" },
              caller: {
                account: { id: "slr_1", name: "Acme" },
                permissions: ["notification.read"],
              },
            },
          }),
        );
      },
    });
    await expect(client.caller()).resolves.toEqual({
      environment: "sandbox",
      account: { id: "slr_1", name: "Acme" },
      permissions: ["notification.read"],
    });
    expect(calls[0]?.url).toBe("https://sandbox-api.paddle.com/");
    expect(calls[0]?.headers.get("paddle-version")).toBe("1");
    expect(calls[0]?.headers.get("authorization")).toBe(
      `Bearer ${SANDBOX_KEY}`,
    );
  });
});
