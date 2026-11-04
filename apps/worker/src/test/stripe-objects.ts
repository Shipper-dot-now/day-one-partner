import { addMonths } from "@dop/core";

/** Stripe objects as webhooks deliver them, with only what we read. */

const PAID_AT = 1_790_000_000;

export function invoice(overrides: Record<string, unknown> = {}) {
  return {
    id: "in_1",
    object: "invoice",
    status: "paid",
    customer: "cus_1",
    customer_email: "buyer@example.com",
    currency: "usd",
    amount_paid: 5_880,
    total: 5_880,
    total_excluding_tax: 4_900,
    created: PAID_AT,
    status_transitions: { paid_at: PAID_AT },
    ...overrides,
  };
}

/** An invoice paid `months` calendar months after the first one. */
export function renewal(id: string, months: number) {
  const paidAt = addMonths(new Date(PAID_AT * 1000), months).getTime() / 1000;
  return invoice({
    id,
    created: paidAt,
    status_transitions: { paid_at: paidAt },
  });
}

export function subscriptionCheckout(clickId: string) {
  return {
    id: "cs_1",
    mode: "subscription",
    payment_status: "paid",
    client_reference_id: clickId,
    customer: "cus_1",
    payment_intent: null,
    invoice: "in_1",
    metadata: {},
    currency: "usd",
    amount_total: 5_880,
    created: PAID_AT,
  };
}

/** A payment Chargebee made through Stripe (pi_cb): no Stripe invoice. */
export function chargebeeCharge(overrides: Record<string, unknown> = {}) {
  return {
    id: "ch_1",
    object: "charge",
    payment_intent: "pi_cb",
    customer: "cus_1",
    billing_details: { email: "billing@chatbots.example" },
    description: "ChargeBee customer: 100042 (billing@chatbots.example)",
    currency: "usd",
    amount: 9_900,
    amount_captured: 9_900,
    captured: true,
    status: "succeeded",
    created: PAID_AT + 100,
    ...overrides,
  };
}

export function refund(overrides: Record<string, unknown> = {}) {
  return {
    id: "re_1",
    object: "refund",
    payment_intent: "pi_1",
    amount: 5_880,
    currency: "usd",
    status: "succeeded",
    ...overrides,
  };
}

export function dispute(overrides: Record<string, unknown> = {}) {
  return {
    id: "dp_1",
    object: "dispute",
    payment_intent: "pi_1",
    amount: 5_880,
    currency: "usd",
    status: "needs_response",
    ...overrides,
  };
}

export function invoicePayment(invoiceId = "in_1", paymentIntentId = "pi_1") {
  return {
    object: "invoice_payment",
    invoice: invoiceId,
    payment: { type: "payment_intent", payment_intent: paymentIntentId },
    status: "paid",
  };
}
