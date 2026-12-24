import { type Executor, providerEvents } from "@dop/db";
import {
  type PolarTakeBack,
  readPolarDispute,
  readPolarPayment,
  readPolarRefund,
} from "@dop/providers";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { settleProviderDisputes } from "../commissions/provider-disputes.ts";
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
    fallbackReferrals: payment.fallbackReferrals,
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

/** Sync records observations in order. Jobs can run in either order. */
export async function latestPolarDispute(
  db: Executor,
  scope: { workspaceId: string; livemode: boolean; accountId: string },
  move: PolarTakeBack,
) {
  const [event] = await db
    .select()
    .from(providerEvents)
    .where(
      and(
        eq(providerEvents.provider, "polar"),
        eq(providerEvents.type, POLAR_DISPUTE_EVENT),
        eq(providerEvents.workspaceId, scope.workspaceId),
        eq(providerEvents.providerAccountId, scope.accountId),
        eq(providerEvents.livemode, scope.livemode),
        sql`coalesce(${providerEvents.payload} -> 'data' ->> 'transaction_id', ${providerEvents.payload} -> 'data' ->> 'order_id') = ${move.orderId}`,
        sql`${providerEvents.payload} -> 'data' ->> 'id' = ${move.objectId}`,
      ),
    )
    .orderBy(desc(providerEvents.receivedAt), desc(providerEvents.id))
    .limit(1);
  if (!event) return null;
  const outcome = takeBackOf(event);
  if (!outcome) throw new Error("Missing Polar dispute outcome");
  return { event, outcome };
}

async function apply(
  context: EventContext,
  event: { id: string; type: string; payload: unknown },
): Promise<void> {
  const move: PolarTakeBack | null = takeBackOf(event);
  const { workspaceId } = context;
  if (!move || !workspaceId) return;
  if (move.kind === "refund")
    return applyProviderTakeBack(
      context,
      { ...move, provider: "polar", paymentId: move.orderId },
      event.id,
    );
  const scope = {
    workspaceId,
    livemode: context.event.livemode,
    accountId: context.event.providerAccountId ?? "",
  };
  const latest = await latestPolarDispute(context.db, scope, move);
  if (!latest) return;
  if (latest.outcome.move === "take")
    await applyProviderTakeBack(
      context,
      { ...latest.outcome, provider: "polar", paymentId: move.orderId },
      latest.event.id,
    );
  await settleProviderDisputes(context.db, {
    workspaceId,
    livemode: scope.livemode,
    provider: "polar",
    paymentId: move.orderId,
    disputes: [
      {
        objectId: move.objectId,
        providerEventId: latest.event.id,
        withdrawn: latest.outcome.move === "take" ? latest.outcome.amount : 0n,
      },
    ],
  });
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
