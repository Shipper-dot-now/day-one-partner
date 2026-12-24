// What each event's object looks like (docs/webhooks.md), for Zaps set up
// before the workspace has any of its own. Money is minor units as text.

const affiliate = {
  id: "019a5c4e-0000-7000-8000-000000000001",
  programId: "019a5c4e-0000-7000-8000-0000000000a1",
  name: "Dana Rivers",
  email: "dana@example.com",
  status: "pending",
  applicationNote: "I write a newsletter about developer tools.",
  codes: ["dana"],
  appliedAt: "2026-11-07T08:10:19.000Z",
  decidedAt: null,
  commission: null,
};

const commission = {
  id: "019a5c4e-0000-7000-8000-000000000002",
  programId: "019a5c4e-0000-7000-8000-0000000000a1",
  affiliate: { id: affiliate.id, name: affiliate.name, email: affiliate.email },
  provider: "stripe",
  stripeCustomerId: "cus_example",
  stripeInvoiceId: "in_example",
  stripePaymentIntentId: "pi_example",
  providerCustomerId: null,
  providerPaymentId: null,
  sale: { amount: "4900", currency: "USD" },
  earned: { amount: "980", currency: "USD" },
  net: { amount: "980", currency: "USD" },
  status: "pending",
  reviewReason: null,
  paidAt: "2026-11-07T08:10:19.000Z",
  dueAt: "2026-12-07T08:10:19.000Z",
};

const payout = {
  id: "019a5c4e-0000-7000-8000-000000000003",
  affiliate: commission.affiliate,
  amount: { amount: "12500", currency: "USD" },
  method: "paypal",
  recipientEmail: "dana@example.com",
  recipientName: "Dana Rivers",
  status: "paid",
  paidAt: "2026-12-01T09:00:00.000Z",
  cancelledAt: null,
  returnedAt: null,
  sentVia: null,
  sentAt: null,
  providerStatus: null,
  providerError: null,
};

const event = (type) => ({
  id: "019a5c4e-8f0b-7c55-b0d4-2f8e7d9b1a33",
  type,
  createdAt: "2026-11-07T08:10:19.000Z",
  livemode: true,
});

module.exports = { affiliate, commission, event, payout };
