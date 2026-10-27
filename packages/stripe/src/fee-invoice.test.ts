import { money } from "@dop/core";
import { describe, expect, it } from "vitest";
import {
  chargeFeeNow,
  feeInvoiceNow,
  readFeeInvoice,
  retryFeeInvoice,
} from "./fee-invoice.ts";
import { type FakeRequest, fakeStripe, stripeList } from "./testing.ts";

const input = {
  customerId: "cus_1",
  subscriptionId: "sub_1",
  workspaceId: "org_1",
  month: "2026-10",
  fee: money(4_900n, "USD"),
};
const PAY_URL = "https://invoice.stripe.test/in_1";
const ours = { kind: "usage_fee", month: "2026-10", workspaceId: "org_1" };
const feeLine = {
  id: "il_1",
  object: "line_item",
  amount: 4_900,
  metadata: { kind: "usage_fee", month: "2026-10" },
};
const invoice = (fields: Record<string, unknown>) => ({
  id: "in_1",
  object: "invoice",
  metadata: ours,
  total: 0,
  status: "draft",
  hosted_invoice_url: null,
  lines: stripeList([]),
  ...fields,
});
/** A draft with the fee on it. */
const withFee = (fields: Record<string, unknown> = {}) =>
  invoice({ total: 4_900, lines: stripeList([feeLine]), ...fields });
const declined = {
  status: 402,
  body: {
    error: {
      type: "card_error",
      code: "card_declined",
      message: "Your card was declined.",
    },
  },
};

/** Stripe, with the customer's invoices and how paying goes. */
function stripeWith(options: {
  invoices?: unknown[];
  payment?: "ok" | "declined";
  /** The invoice as Stripe reads it back. */
  readBack?: unknown;
}) {
  const requests: FakeRequest[] = [];
  /** Stripe's answer to each call, by method and path. */
  const answer = ({ method, path }: FakeRequest): unknown => {
    if (method === "GET" && path === "/v1/invoices")
      return stripeList(options.invoices ?? []);
    if (method === "GET") return options.readBack ?? withFee();
    if (path === "/v1/invoices") return invoice({});
    if (path === "/v1/invoiceitems")
      return { id: "ii_1", object: "invoiceitem" };
    if (path.endsWith("/finalize"))
      return withFee({ status: "open", hosted_invoice_url: PAY_URL });
    return withFee({ status: "paid", hosted_invoice_url: PAY_URL });
  };
  const stripe = fakeStripe((request) => {
    requests.push(request);
    if (request.path.endsWith("/pay") && options.payment === "declined") {
      return declined;
    }
    return { status: 200, body: answer(request) };
  })("sk_test_1");
  const posts = () =>
    requests.filter((r) => r.method === "POST").map((r) => r.path);
  return { stripe, requests, posts };
}

describe("chargeFeeNow", () => {
  it("invoices the fee on the subscription and charges it at once", async () => {
    const { stripe, requests, posts } = stripeWith({ payment: "ok" });
    expect(await chargeFeeNow(stripe, input)).toEqual({
      invoiceId: "in_1",
      outcome: "paid",
      payUrl: PAY_URL,
    });
    expect(posts()).toEqual([
      "/v1/invoices",
      "/v1/invoiceitems",
      "/v1/invoices/in_1/finalize",
      "/v1/invoices/in_1/pay",
    ]);
    const created = requests.find(
      (r) => r.method === "POST" && r.path === "/v1/invoices",
    );
    expect(created?.body.get("subscription")).toBe("sub_1");
    expect(created?.body.get("auto_advance")).toBe("false");
    const item = requests.find((r) => r.path === "/v1/invoiceitems");
    expect(item?.body.get("amount")).toBe("4900");
    expect(item?.body.get("invoice")).toBe("in_1");
  });

  it("leaves a declined fee open, with the page to pay it", async () => {
    const { stripe } = stripeWith({
      payment: "declined",
      readBack: withFee({ status: "open", hosted_invoice_url: PAY_URL }),
    });
    expect(await chargeFeeNow(stripe, input)).toEqual({
      invoiceId: "in_1",
      outcome: "open",
      payUrl: PAY_URL,
    });
  });

  it("finishes a draft a crash left with its fee, without adding it again", async () => {
    const { stripe, posts } = stripeWith({
      invoices: [withFee()],
      payment: "ok",
    });
    expect((await chargeFeeNow(stripe, input)).outcome).toBe("paid");
    expect(posts()).toEqual([
      "/v1/invoices/in_1/finalize",
      "/v1/invoices/in_1/pay",
    ]);
  });

  it("finalizes a fee that tax has added to", async () => {
    const { stripe } = stripeWith({
      invoices: [withFee({ total: 5_390 })],
      readBack: withFee({ total: 5_390 }),
      payment: "ok",
    });
    expect((await chargeFeeNow(stripe, input)).outcome).toBe("paid");
  });

  it("never charges a month's fee twice", async () => {
    const { stripe, posts } = stripeWith({
      invoices: [
        invoice({ id: "in_old", metadata: { ...ours, month: "2026-09" } }),
        withFee({ status: "paid" }),
      ],
    });
    expect((await chargeFeeNow(stripe, input)).outcome).toBe("paid");
    expect(posts()).toEqual([]);
  });

  it("never finalizes a draft without its fee on it", async () => {
    const { stripe, posts } = stripeWith({ readBack: invoice({}) });
    await expect(chargeFeeNow(stripe, input)).rejects.toThrow(
      "doesn't carry its fee",
    );
    expect(posts()).not.toContain("/v1/invoices/in_1/finalize");
  });
});

describe("feeInvoiceNow", () => {
  it("reads where an invoice stands now", async () => {
    const { stripe } = stripeWith({
      readBack: withFee({ status: "void", hosted_invoice_url: PAY_URL }),
    });
    expect(await feeInvoiceNow(stripe, "in_1")).toEqual({
      invoiceId: "in_1",
      outcome: "void",
      payUrl: PAY_URL,
    });
  });
});

describe("retryFeeInvoice", () => {
  const retry = { invoiceId: "in_1", card: "pm_new" };

  it("pays an unpaid fee with the card just saved", async () => {
    const { stripe, requests } = stripeWith({
      readBack: withFee({ status: "open", hosted_invoice_url: PAY_URL }),
      payment: "ok",
    });
    expect((await retryFeeInvoice(stripe, retry)).outcome).toBe("paid");
    const paid = requests.find((r) => r.path === "/v1/invoices/in_1/pay");
    expect(paid?.body.get("payment_method")).toBe("pm_new");
  });

  it("leaves it open when the new card is declined too", async () => {
    const { stripe } = stripeWith({
      readBack: withFee({ status: "open", hosted_invoice_url: PAY_URL }),
      payment: "declined",
    });
    expect((await retryFeeInvoice(stripe, retry)).outcome).toBe("open");
  });

  it("never pays one already paid or void", async () => {
    const { stripe, posts } = stripeWith({
      readBack: withFee({ status: "paid" }),
    });
    expect((await retryFeeInvoice(stripe, retry)).outcome).toBe("paid");
    expect(posts()).toEqual([]);
  });
});

describe("readFeeInvoice", () => {
  it("reads our fee invoices and ignores the rest", () => {
    expect(readFeeInvoice({ id: "in_1", metadata: ours })).toEqual({
      invoiceId: "in_1",
      workspaceId: "org_1",
      month: "2026-10",
    });
    expect(readFeeInvoice({ id: "in_2", metadata: {} })).toBeNull();
    expect(readFeeInvoice({ id: "in_3", metadata: null })).toBeNull();
  });
});
