import { providerEvents } from "@dop/db";
import {
  type PaddleAdjustment,
  readPaddleAdjustment,
  readPaddlePayment,
} from "@dop/providers";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { EventContext, EventHandler } from "../stripe-events/context.ts";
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

/** The transaction's chargebacks and their reversals, oldest first. */
function chargebacksIn(events: Stored[]) {
  const seen = new Map<string, { at: string; adjustment: PaddleAdjustment }>();
  for (const event of events) {
    const adjustment = readPaddleAdjustment(dataOf(event.payload));
    if (adjustment?.kind !== "dispute") continue;
    seen.set(adjustment.adjustmentId, {
      at: Envelope.parse(event.payload).occurred_at ?? "",
      adjustment,
    });
  }
  const ordered = [...seen.values()]
    .sort(
      (a, b) =>
        a.at.localeCompare(b.at) ||
        a.adjustment.adjustmentId.localeCompare(b.adjustment.adjustmentId),
    )
    .map((entry) => entry.adjustment);
  return {
    chargebacks: ordered.filter((a) => a.move !== "reverse_dispute"),
    reversals: ordered.filter((a) => a.move === "reverse_dispute"),
  };
}

/**
 * Paddle's chargeback_reverse doesn't say which chargeback it reverses, so
 * reversals are paired with the transaction's chargebacks in the order
 * they happened, and each paired chargeback's commission is restored.
 * Run whenever either arrives, so the result doesn't depend on order;
 * restoring is keyed, so repeats do nothing.
 */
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
        eq(providerEvents.livemode, context.event.livemode),
        inArray(providerEvents.type, ADJUSTMENTS),
        sql`coalesce(${providerEvents.payload} -> 'data' ->> 'transaction_id', ${providerEvents.payload} -> 'data' ->> 'order_id') = ${transactionId}`,
      ),
    );
  const { chargebacks, reversals } = chargebacksIn([...stored, context.event]);
  for (const [index, reversal] of reversals.entries()) {
    const chargeback = chargebacks[index];
    if (!chargeback) break;
    await applyProviderTakeBack(
      context,
      {
        provider: "paddle",
        paymentId: transactionId,
        objectId: chargeback.adjustmentId,
        kind: "dispute",
        move: "restore",
        amount: reversal.amount,
        currency: reversal.currency,
      },
      context.event.id,
    );
  }
}

async function applyAdjustment(context: EventContext, event: Stored) {
  const adjustment = readPaddleAdjustment(dataOf(event.payload));
  if (!adjustment) return;
  if (adjustment.move !== "reverse_dispute") {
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
