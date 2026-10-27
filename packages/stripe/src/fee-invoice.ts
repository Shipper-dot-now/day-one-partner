import type { Money } from "@dop/core";
import Stripe from "stripe";
import { z } from "zod";

type Invoice = Stripe.Invoice;

type FeeInput = {
  customerId: string;
  /** Its card pays the invoice. */
  subscriptionId: string;
  workspaceId: string;
  month: string;
  fee: Money;
};

/**
 * Where a month's fee invoice stands: paid; void, when our staff waived it
 * in Stripe; or open, when the card failed and the owner pays on `payUrl`.
 * Stripe keeps retrying an open one by itself, and we retry it at once
 * when the owner saves a new card (adoptSavedCard).
 */
export type FeeInvoice = {
  invoiceId: string;
  outcome: "paid" | "void" | "open";
  payUrl: string | null;
};

const OUTCOMES: Partial<Record<string, FeeInvoice["outcome"]>> = {
  paid: "paid",
  void: "void",
};

/** The month's fee invoice, found or created as an empty draft. */
async function invoiceFor(stripe: Stripe, input: FeeInput): Promise<Invoice> {
  const existing = await stripe.invoices
    .list({ customer: input.customerId, limit: 100 })
    .autoPagingToArray({ limit: 1_000 });
  const found = existing.find(
    ({ metadata }) =>
      metadata?.kind === "usage_fee" && metadata.month === input.month,
  );
  if (found) return found;
  return stripe.invoices.create(
    {
      customer: input.customerId,
      subscription: input.subscriptionId,
      collection_method: "charge_automatically",
      // We finalize it once the fee is on it: a draft left by a crash
      // must never finalize empty and count as paid.
      auto_advance: false,
      pending_invoice_items_behavior: "exclude",
      description: `Day One Partner: ${input.month} went over the free limit`,
      metadata: {
        kind: "usage_fee",
        month: input.month,
        workspaceId: input.workspaceId,
      },
    },
    { idempotencyKey: `fee-invoice:${input.workspaceId}:${input.month}` },
  );
}

/** Whether the invoice carries the month's fee line, at its amount. */
const hasFee = (invoice: Invoice, input: FeeInput) =>
  invoice.lines.data.some(
    (line) =>
      line.metadata.kind === "usage_fee" &&
      line.metadata.month === input.month &&
      line.amount === Number(input.fee.amount),
  );

/**
 * Puts the fee on the draft, unless a try before a crash already did, and
 * finalizes it. It's read back first: a draft is never finalized without
 * the fee on it, since an empty one would count as paid.
 */
async function finalize(
  stripe: Stripe,
  invoice: Invoice,
  input: FeeInput,
): Promise<Invoice> {
  if (!hasFee(invoice, input)) {
    await stripe.invoiceItems.create(
      {
        customer: input.customerId,
        invoice: invoice.id,
        amount: Number(input.fee.amount),
        currency: input.fee.currency.toLowerCase(),
        description: `Day One Partner fee for ${input.month}`,
        metadata: { kind: "usage_fee", month: input.month },
      },
      // Keyed by this draft: another draft never gets this one's item back.
      { idempotencyKey: `fee-invoice-item:${invoice.id}` },
    );
  }
  const ready = await stripe.invoices.retrieve(invoice.id);
  if (!hasFee(ready, input) || ready.total <= 0) {
    throw new Error(`Fee invoice ${invoice.id} doesn't carry its fee`);
  }
  return stripe.invoices.finalizeInvoice(invoice.id, { auto_advance: true });
}

/**
 * Charges the card now, the subscription's unless one is named; a decline
 * leaves the invoice open to pay later.
 */
async function pay(
  stripe: Stripe,
  invoiceId: string,
  card?: string,
): Promise<Invoice> {
  try {
    return await stripe.invoices.pay(
      invoiceId,
      card ? { payment_method: card } : {},
    );
  } catch (error) {
    const declined =
      error instanceof Stripe.errors.StripeCardError ||
      (error instanceof Stripe.errors.StripeInvalidRequestError &&
        error.code === "invoice_payment_intent_requires_action");
    if (!declined) throw error;
    return stripe.invoices.retrieve(invoiceId);
  }
}

/**
 * Charges a month's fee now, on its own invoice paid by the subscription's
 * card, once. A retry finds the month's invoice by its metadata and carries
 * on from where the last try stopped, long after Stripe's idempotency keys
 * have expired, so it never charges twice.
 */
export async function chargeFeeNow(
  stripe: Stripe,
  input: FeeInput,
): Promise<FeeInvoice> {
  let invoice = await invoiceFor(stripe, input);
  if (invoice.status === "draft")
    invoice = await finalize(stripe, invoice, input);
  if (invoice.status === "open") invoice = await pay(stripe, invoice.id);
  return stateOf(invoice);
}

const stateOf = (invoice: Invoice): FeeInvoice => ({
  invoiceId: invoice.id,
  outcome: OUTCOMES[invoice.status ?? ""] ?? "open",
  payUrl: invoice.hosted_invoice_url ?? null,
});

/**
 * A fee invoice as Stripe has it now: the daily check behind its webhooks,
 * so a missed `invoice.paid` never keeps a workspace locked.
 */
export async function feeInvoiceNow(
  stripe: Stripe,
  invoiceId: string,
): Promise<FeeInvoice> {
  return stateOf(await stripe.invoices.retrieve(invoiceId));
}

/**
 * Tries an unpaid fee again on the card the owner just saved, straight
 * away rather than at Stripe's next scheduled retry. One already paid or
 * void is left as it is.
 */
export async function retryFeeInvoice(
  stripe: Stripe,
  input: { invoiceId: string; card: string },
): Promise<FeeInvoice> {
  const invoice = await stripe.invoices.retrieve(input.invoiceId);
  if (invoice.status !== "open") return stateOf(invoice);
  return stateOf(await pay(stripe, invoice.id, input.card));
}

const FeeInvoiceEvent = z.object({
  id: z.string(),
  metadata: z
    .object({
      kind: z.string().optional(),
      month: z.string().optional(),
      workspaceId: z.string().optional(),
    })
    .nullish(),
});

/** A fee invoice's month and workspace, from one of its events; null if not ours. */
export function readFeeInvoice(object: unknown): {
  invoiceId: string;
  workspaceId: string;
  month: string;
} | null {
  const { id, metadata } = FeeInvoiceEvent.parse(object);
  if (
    metadata?.kind !== "usage_fee" ||
    !metadata.month ||
    !metadata.workspaceId
  ) {
    return null;
  }
  return {
    invoiceId: id,
    workspaceId: metadata.workspaceId,
    month: metadata.month,
  };
}
