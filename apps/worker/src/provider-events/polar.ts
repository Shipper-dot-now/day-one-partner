import {
  type PolarTakeBack,
  readPolarDispute,
  readPolarPayment,
  readPolarRefund,
} from "@dop/providers";
import { z } from "zod";
import type { EventContext, EventHandler } from "../stripe-events/context.ts";
import {
  applyProviderTakeBack,
  onProviderSale,
  type ProviderReaders,
  type ProviderSale,
} from "./sales.ts";

const Envelope = z.object({ data: z.unknown() });
const dataOf = (payload: unknown) => Envelope.parse(payload).data;

/**
 * Polar sends no dispute events, so catch-up stores each lost or won
 * dispute it finds as an event of this type (see provider-sync).
 */
export const POLAR_DISPUTE_EVENT = "dispute.synced";

function saleOf(payload: unknown): ProviderSale | null {
  const payment = readPolarPayment(dataOf(payload));
  if (!payment) return null;
  return {
    provider: "polar",
    paymentId: payment.orderId,
    customerId: payment.customerId,
    customerEmail: payment.customerEmail,
    referral: payment.referral,
    currency: payment.currency,
    paid: payment.paid,
    total: payment.total,
    totalExcludingTax: payment.totalExcludingTax,
    paidAt: payment.paidAt,
  };
}

function takeBackOf(event: { type: string; payload: unknown }) {
  const object = dataOf(event.payload);
  return event.type === POLAR_DISPUTE_EVENT
    ? readPolarDispute(object)
    : readPolarRefund(object);
}

async function apply(
  context: EventContext,
  event: { id: string; type: string; payload: unknown },
): Promise<void> {
  const move: PolarTakeBack | null = takeBackOf(event);
  if (!move) return;
  await applyProviderTakeBack(
    context,
    { ...move, provider: "polar", paymentId: move.orderId },
    event.id,
  );
}

export const polarReaders: ProviderReaders = {
  paymentTypes: ["order.paid"],
  takeBackTypes: ["refund.created", "refund.updated", POLAR_DISPUTE_EVENT],
  sale: (event) => saleOf(event.payload),
  applyTakeBack: apply,
};

/** Polar event types the system acts on; others are stored only. */
export const polarEventHandlers: Readonly<Record<string, EventHandler>> = {
  "order.paid": async (context) => {
    const sale = saleOf(context.event.payload);
    if (sale) await onProviderSale(context, polarReaders, sale);
  },
  "refund.created": (context) => apply(context, context.event),
  "refund.updated": (context) => apply(context, context.event),
  [POLAR_DISPUTE_EVENT]: (context) => apply(context, context.event),
};
