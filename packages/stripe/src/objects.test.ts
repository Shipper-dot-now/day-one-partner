import { describe, expect, it } from "vitest";
import {
  readInvoicePayment,
  readMoneyTakenBack,
  readOneOffCheckout,
  readPaidInvoice,
} from "./objects.ts";

const paidAt = 1_790_000_000;

describe("readPaidInvoice", () => {
  const current = {
    id: "in_1",
    object: "invoice",
    status: "paid",
    customer: "cus_1",
    customer_email: "buyer@example.com",
    currency: "usd",
    amount_paid: 5_880,
    total: 5_880,
    total_excluding_tax: 4_900,
    total_taxes: [{ amount: 980 }],
    created: paidAt - 60,
    status_transitions: { paid_at: paidAt },
    parent: { subscription_details: { subscription: "sub_1" } },
  };

  it("reads an invoice in our pinned API version", () => {
    expect(readPaidInvoice(current)).toEqual({
      invoiceId: "in_1",
      customerId: "cus_1",
      customerEmail: "buyer@example.com",
      currency: "USD",
      paid: 5_880n,
      total: 5_880n,
      totalExcludingTax: 4_900n,
      paidAt: new Date(paidAt * 1000),
      paymentIntentId: null,
    });
  });

  it("reads an older version's invoice, with tax and payment intent", () => {
    const older = {
      id: "in_2",
      status: "paid",
      customer: { id: "cus_2" },
      currency: "eur",
      amount_paid: 1_200,
      total: 1_200,
      tax: 200,
      created: paidAt,
      payment_intent: "pi_2",
      subscription: "sub_2",
    };
    expect(readPaidInvoice(older)).toMatchObject({
      customerId: "cus_2",
      currency: "EUR",
      totalExcludingTax: 1_000n,
      paymentIntentId: "pi_2",
    });
  });

  it("ignores invoices that aren't paid", () => {
    expect(readPaidInvoice({ ...current, status: "open" })).toBeNull();
  });
});

describe("readOneOffCheckout", () => {
  const session = {
    mode: "payment",
    payment_status: "paid",
    invoice: null,
    payment_intent: "pi_1",
    customer: null,
    customer_details: { email: "guest@example.com" },
    currency: "gbp",
    amount_total: 12_000,
    total_details: { amount_tax: 2_000 },
    created: paidAt,
  };

  it("reads a paid one-off payment", () => {
    expect(readOneOffCheckout(session)).toEqual({
      paymentIntentId: "pi_1",
      customerId: null,
      customerEmail: "guest@example.com",
      currency: "GBP",
      paid: 12_000n,
      total: 12_000n,
      totalExcludingTax: 10_000n,
      paidAt: new Date(paidAt * 1000),
    });
  });

  it.each([
    ["subscriptions", { mode: "subscription" }],
    ["invoiced payments", { invoice: "in_1" }],
    ["unpaid sessions", { payment_status: "unpaid" }],
  ])("leaves %s to their invoices or to later", (_, overrides) => {
    expect(readOneOffCheckout({ ...session, ...overrides })).toBeNull();
  });
});

describe("refunds, disputes and invoice payments", () => {
  it("reads a refund or dispute", () => {
    expect(
      readMoneyTakenBack({
        id: "re_1",
        payment_intent: "pi_1",
        amount: 500,
        currency: "usd",
        status: "succeeded",
      }),
    ).toEqual({
      id: "re_1",
      paymentIntentId: "pi_1",
      amount: 500n,
      currency: "USD",
      status: "succeeded",
    });
  });

  it("reads which invoice a payment paid", () => {
    expect(
      readInvoicePayment({
        invoice: "in_1",
        payment: { type: "payment_intent", payment_intent: "pi_1" },
      }),
    ).toEqual({ invoiceId: "in_1", paymentIntentId: "pi_1" });
    expect(readInvoicePayment({ invoice: "in_1", payment: null })).toBeNull();
  });
});
