import type { ImportedCustomer } from "@dop/db";
import {
  type PaidInvoice,
  readInvoicePayment,
  readOneOffCheckout,
  readPaidInvoice,
  type Stripe,
} from "@dop/stripe";
import type { Payment } from "../commissions/earn.ts";

type ScanResult = {
  payments: Payment[];
  links: { invoiceId: string; paymentIntentId: string }[];
  phase: ImportedCustomer["catchupPhase"];
  cursor: string | null;
};
export function scanCustomerPayments(
  stripe: Stripe,
  row: ImportedCustomer,
): Promise<ScanResult> {
  if (!row.stripeCustomerId || !row.catchupWatermark)
    throw new Error("Customer billing identity is missing");
  const params = {
    customer: row.stripeCustomerId,
    created: { lte: Math.floor(row.catchupWatermark.getTime() / 1000) },
    limit: 50,
    ...(row.catchupCursor ? { starting_after: row.catchupCursor } : {}),
  };
  return row.catchupPhase === "invoices"
    ? scanInvoices(stripe, row, params)
    : scanCheckouts(stripe, row, params);
}
async function scanInvoices(
  stripe: Stripe,
  row: ImportedCustomer,
  params: {
    customer: string;
    created: { lte: number };
    limit: number;
    starting_after?: string;
  },
): Promise<ScanResult> {
  const page = await stripe.invoices.list({
    ...params,
    status: "paid",
  });
  const payments: Payment[] = [];
  const links: ScanResult["links"] = [];
  for (const raw of page.data) {
    if (raw.livemode !== row.livemode)
      throw new Error("Invoice mode differs from customer mode");
    const payment = readPaidInvoice(raw);
    if (!payment || payment.paidAt <= row.cutoverAt) continue;
    payments.push(payment);
    links.push(...(await invoicePaymentLinks(stripe, payment)));
  }
  return {
    payments,
    links,
    phase: page.has_more ? "invoices" : "checkouts",
    cursor: page.has_more ? (page.data.at(-1)?.id ?? null) : null,
  };
}
async function scanCheckouts(
  stripe: Stripe,
  row: ImportedCustomer,
  params: {
    customer: string;
    created: { lte: number };
    limit: number;
    starting_after?: string;
  },
): Promise<ScanResult> {
  const page = await stripe.checkout.sessions.list({
    ...params,
  });
  const payments: Payment[] = [];
  for (const raw of page.data) {
    if (raw.livemode !== row.livemode)
      throw new Error("Checkout mode differs from customer mode");
    const payment = readOneOffCheckout(raw);
    if (payment && payment.paidAt > row.cutoverAt)
      payments.push({ ...payment, invoiceId: null });
  }
  return {
    payments,
    links: [],
    phase: page.has_more ? "checkouts" : "events",
    cursor: page.has_more ? (page.data.at(-1)?.id ?? null) : null,
  };
}

async function invoicePaymentLinks(stripe: Stripe, payment: PaidInvoice) {
  const links: ScanResult["links"] = [];
  if (payment.paymentIntentId)
    links.push({
      invoiceId: payment.invoiceId,
      paymentIntentId: payment.paymentIntentId,
    });
  for await (const item of stripe.invoicePayments.list({
    invoice: payment.invoiceId,
    limit: 100,
  })) {
    const link = readInvoicePayment(item);
    if (link) links.push(link);
  }
  return links;
}
