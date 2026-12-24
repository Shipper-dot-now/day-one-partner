import { providerEvents } from "@dop/db";
import { readPaddleAdjustment, readPaddlePayment } from "@dop/providers";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { settleProviderDisputes } from "../commissions/provider-disputes.ts";
import type { EventContext, EventHandler } from "../stripe-events/context.ts";
import { chargebacksIn } from "./chargebacks.ts";
import {
  applyProviderTakeBack,
  onProviderSale,
  type ProviderReaders,
  type ProviderSale,
} from "./sales.ts";

const Envelope = z.object({
  occurred_at: z.string().optional(),
  data: z.unknown(),
});
const dataOf = (payload: unknown) => Envelope.parse(payload).data;

const ADJUSTMENTS = ["adjustment.created", "adjustment.updated"];

function saleOf(payload: unknown, email: string | null): ProviderSale | null {
  const payment = readPaddlePayment(dataOf(payload));
  if (!payment) return null;
  return {
    provider: "paddle",
    paymentId: payment.transactionId,
    customerId: payment.customerId,
    customerEmail: email,
    referral: payment.referral,
    currency: payment.currency,
    paid: payment.paid,
    total: payment.total,
    totalExcludingTax: payment.totalExcludingTax,
    paidAt: payment.paidAt,
  };
}

type Stored = { id: string; type: string; payload: unknown };

async function settleChargebackReversals(
  context: EventContext,
  transactionId: string,
) {
  const { workspaceId } = context;
  if (!workspaceId) return;
  const stored = await context.db
    .select({
      id: providerEvents.id,
      type: providerEvents.type,
      payload: providerEvents.payload,
    })
    .from(providerEvents)
    .where(
      and(
        eq(providerEvents.workspaceId, workspaceId),
        eq(providerEvents.provider, "paddle"),
        eq(
          providerEvents.providerAccountId,
          context.event.providerAccountId ?? "",
        ),
        eq(providerEvents.livemode, context.event.livemode),
        inArray(providerEvents.type, ADJUSTMENTS),
        sql`coalesce(${providerEvents.payload} -> 'data' ->> 'transaction_id', ${providerEvents.payload} -> 'data' ->> 'order_id') = ${transactionId}`,
      ),
    );
  await settleProviderDisputes(context.db, {
    workspaceId,
    livemode: context.event.livemode,
    provider: "paddle",
    paymentId: transactionId,
    disputes: chargebacksIn(stored),
  });
}

async function applyAdjustment(context: EventContext, event: Stored) {
  const adjustment = readPaddleAdjustment(dataOf(event.payload));
  if (!adjustment) return;
  if (adjustment.move === "take") {
    await applyProviderTakeBack(
      context,
      {
        provider: "paddle",
        paymentId: adjustment.transactionId,
        objectId: adjustment.adjustmentId,
        kind: adjustment.kind,
        move: adjustment.move,
        amount: adjustment.amount,
        currency: adjustment.currency,
      },
      event.id,
    );
  }
  if (adjustment.kind === "dispute")
    await settleChargebackReversals(context, adjustment.transactionId);
}

export const paddleReaders: ProviderReaders = {
  paymentTypes: ["transaction.completed"],
  takeBackTypes: ADJUSTMENTS,
  sale: (event) => saleOf(event.payload, null),
  applyTakeBack: applyAdjustment,
};

/** Paddle event types the system acts on; others are stored only. */
export const paddleEventHandlers: Readonly<Record<string, EventHandler>> = {
  "transaction.completed": async (context) => {
    const sale = saleOf(context.event.payload, context.customerEmail ?? null);
    if (sale) await onProviderSale(context, paddleReaders, sale);
  },
  "adjustment.created": (context) => applyAdjustment(context, context.event),
  "adjustment.updated": (context) => applyAdjustment(context, context.event),
};
