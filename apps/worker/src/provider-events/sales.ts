import {
  type PaymentProvider,
  type ProviderEvent,
  providerEvents,
} from "@dop/db";
import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import {
  attributeSale,
  type SaleInput,
} from "../attribution/attribute-sale.ts";
import { earnCommission } from "../commissions/earn.ts";
import { reinstate, takeBack } from "../commissions/take-back.ts";
import type { EventContext } from "../stripe-events/context.ts";

/** One payment by a Paddle or Polar customer. */
export type ProviderSale = {
  provider: PaymentProvider;
  paymentId: string;
  customerId: string;
  customerEmail: string | null;
  referral: string | null;
  fallbackReferrals?: string[] | undefined;
  currency: string;
  paid: bigint;
  total: bigint;
  totalExcludingTax: bigint;
  paidAt: Date;
};

/** Money a refund or dispute took back, or that came back. */
export type ProviderTakeBack = {
  provider: PaymentProvider;
  paymentId: string;
  objectId: string;
  kind: "refund" | "dispute";
  move: "take" | "restore";
  amount: bigint;
  currency: string;
};

/** Reads each provider's stored events: the payments and the take-backs. */
export type ProviderReaders = {
  paymentTypes: string[];
  takeBackTypes: string[];
  sale: (event: { payload: unknown }) => ProviderSale | null;
  /** Applies one stored take-back event (some need more than one move). */
  applyTakeBack: (
    context: EventContext,
    event: { id: string; type: string; payload: unknown },
  ) => Promise<void>;
};

// The expressions provider_events' Paddle and Polar indexes are on.
const customerOf = sql`${providerEvents.payload} -> 'data' ->> 'customer_id'`;
const paymentOf = sql`coalesce(${providerEvents.payload} -> 'data' ->> 'transaction_id', ${providerEvents.payload} -> 'data' ->> 'order_id')`;

/** Moves commission for one take-back, keyed per provider and object. */
export async function applyProviderTakeBack(
  context: EventContext,
  move: ProviderTakeBack,
  providerEventId: string,
): Promise<void> {
  const { workspaceId } = context;
  if (!workspaceId) return;
  const action = move.move === "take" ? takeBack : reinstate;
  await action(context.db, {
    workspaceId,
    livemode: context.event.livemode,
    kind: move.kind,
    object: {
      id: move.objectId,
      paymentIntentId: null,
      amount: move.amount,
      currency: move.currency,
      status: move.move,
    },
    providerPayment: { provider: move.provider, paymentId: move.paymentId },
    providerEventId,
  });
}

/**
 * Refunds and disputes stored before their payment's commission existed:
 * applied when it's earned, so the result doesn't depend on the order
 * events were handled in.
 */
async function applyEarlierTakeBacks(
  context: EventContext,
  readers: ProviderReaders,
  sale: ProviderSale,
) {
  const { workspaceId } = context;
  if (!workspaceId) return;
  const earlier = await context.db
    .select({
      id: providerEvents.id,
      type: providerEvents.type,
      payload: providerEvents.payload,
    })
    .from(providerEvents)
    .where(
      and(
        eq(providerEvents.workspaceId, workspaceId),
        eq(providerEvents.provider, sale.provider),
        eq(
          providerEvents.providerAccountId,
          context.event.providerAccountId ?? "",
        ),
        eq(providerEvents.livemode, context.event.livemode),
        inArray(providerEvents.type, readers.takeBackTypes),
        sql`${paymentOf} = ${sale.paymentId}`,
      ),
    )
    .orderBy(asc(providerEvents.receivedAt), asc(providerEvents.id));
  for (const event of earlier) await readers.applyTakeBack(context, event);
}

/** Earns on one payment, then applies its refunds stored so far. */
async function earnSale(
  context: EventContext,
  readers: ProviderReaders,
  sale: ProviderSale,
) {
  const { workspaceId } = context;
  if (!workspaceId) return;
  await earnCommission(context.db, {
    workspaceId,
    livemode: context.event.livemode,
    payment: {
      provider: sale.provider,
      providerPaymentId: sale.paymentId,
      invoiceId: null,
      paymentIntentId: null,
      customerId: sale.customerId,
      customerEmail: sale.customerEmail,
      currency: sale.currency,
      paid: sale.paid,
      total: sale.total,
      totalExcludingTax: sale.totalExcludingTax,
      paidAt: sale.paidAt,
    },
    providerEventId: context.event.id,
    initialPaymentHistory: context.initialPaymentHistory,
    hashIp: context.hashIp,
  });
  await applyEarlierTakeBacks(context, readers, sale);
}

/**
 * The customer's payments stored before their referral existed (a sign-up
 * matched later, or events handled out of order), in the order they were
 * paid: a program paying on the first payment must pay on the real first.
 */
async function earnPastSales(
  context: EventContext,
  readers: ProviderReaders,
  sale: ProviderSale,
) {
  const { workspaceId } = context;
  if (!workspaceId) return;
  const earlier = await context.db
    .select({ payload: providerEvents.payload })
    .from(providerEvents)
    .where(
      and(
        eq(providerEvents.workspaceId, workspaceId),
        eq(providerEvents.provider, sale.provider),
        eq(
          providerEvents.providerAccountId,
          context.event.providerAccountId ?? "",
        ),
        eq(providerEvents.livemode, context.event.livemode),
        inArray(providerEvents.type, readers.paymentTypes),
        isNotNull(providerEvents.processedAt),
        sql`${customerOf} = ${sale.customerId}`,
      ),
    );
  // The same customer, so the same email, for the self-referral check
  // (Paddle's stored events don't carry it). The sale being handled takes
  // its own place among them.
  const sales = [...earlier.map((event) => readers.sale(event)), sale]
    .filter((past) => past !== null)
    .map((past) => ({
      ...past,
      customerEmail: past.customerEmail ?? sale.customerEmail,
    }))
    .sort((a, b) => a.paidAt.getTime() - b.paidAt.getTime());
  for (const past of sales) await earnSale(context, readers, past);
}

/** Who a Paddle or Polar payment may credit, as attribution reads it. */
export function saleInputOf(
  sale: ProviderSale,
  from: {
    workspaceId: string;
    event: Pick<ProviderEvent, "id" | "livemode">;
  },
): SaleInput {
  return {
    workspaceId: from.workspaceId,
    livemode: from.event.livemode,
    referral: sale.referral,
    fallbackReferrals: sale.fallbackReferrals,
    stripeCustomerId: null,
    stripePaymentIntentId: null,
    providerCustomer: { provider: sale.provider, customerId: sale.customerId },
    source: "checkout",
    providerEventId: from.event.id,
    at: sale.paidAt,
    paidAt: sale.paidAt,
    email: sale.customerEmail,
  };
}

/**
 * A Paddle or Polar payment: credits the customer to the affiliate the
 * referral (or their sign-up) names, the first time, and earns on it.
 */
export async function onProviderSale(
  context: EventContext,
  readers: ProviderReaders,
  sale: ProviderSale,
): Promise<void> {
  const { workspaceId } = context;
  if (!workspaceId) return;
  const credited = await attributeSale(context.db, {
    ...saleInputOf(sale, { workspaceId, event: context.event }),
    firstPayment: context.firstPayment,
  });
  if (credited === "attributed" || typeof credited === "object")
    await earnPastSales(context, readers, sale);
  await earnSale(context, readers, sale);
}
