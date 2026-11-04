import { invoicePayments, providerEvents } from "@dop/db";
import {
  type PaidInvoice,
  readCapturedCharge,
  readInvoicePayment,
  readMoneyTakenBack,
  readOneOffCheckout,
  readPaidInvoice,
} from "@dop/stripe";
import { and, asc, eq, isNotNull, like, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { EventContext } from "../stripe-events/context.ts";
import { chargePayment, earnCommission, type Payment } from "./earn.ts";
import { reinstate, takeBack } from "./take-back.ts";

const Event = z.object({ data: z.object({ object: z.unknown() }) });
const objectOf = (context: EventContext) =>
  Event.parse(context.event.payload).data.object;

/** Earns on a payment in the event's workspace, if the customer was referred. */
function earn(context: EventContext, workspaceId: string, payment: Payment) {
  return earnCommission(context.db, {
    workspaceId,
    livemode: context.event.livemode,
    payment,
    providerEventId: context.event.id,
    hashIp: context.hashIp,
    initialPaymentHistory: context.initialPaymentHistory,
  });
}

/** Remembers which invoice a payment paid, for later refunds and disputes. */
function linkPayment(
  context: EventContext,
  workspaceId: string,
  link: { invoiceId: string; paymentIntentId: string },
) {
  return context.db
    .insert(invoicePayments)
    .values({
      workspaceId,
      livemode: context.event.livemode,
      stripeInvoiceId: link.invoiceId,
      stripePaymentIntentId: link.paymentIntentId,
    })
    .onConflictDoNothing();
}

/** A paid invoice: subscriptions, upgrades, renewals and invoiced sales. */
export async function onInvoicePaid(context: EventContext): Promise<void> {
  const { workspaceId } = context;
  if (!workspaceId) return;
  const invoice = readPaidInvoice(objectOf(context));
  if (!invoice) return;
  if (invoice.paymentIntentId) {
    await linkPayment(context, workspaceId, {
      invoiceId: invoice.invoiceId,
      paymentIntentId: invoice.paymentIntentId,
    });
  }
  await earnInvoice(context, workspaceId, invoice);
}

/** Which invoice a payment paid (newer API versions say so separately). */
export async function onInvoicePaymentPaid(
  context: EventContext,
): Promise<void> {
  const { workspaceId } = context;
  const link = readInvoicePayment(objectOf(context));
  if (!workspaceId || !link) return;
  await linkPayment(context, workspaceId, link);
  await applyEarlierTakeBacks(context, workspaceId, link.paymentIntentId);
}

/** A paid one-off Checkout payment that created no invoice. */
export async function onCheckoutPaid(context: EventContext): Promise<void> {
  const { workspaceId } = context;
  const payment = readOneOffCheckout(objectOf(context));
  if (!workspaceId || !payment) return;
  await earn(context, workspaceId, { ...payment, invoiceId: null });
  await applyEarlierTakeBacks(context, workspaceId, payment.paymentIntentId);
}

/**
 * A payment a billing tool such as Chargebee made through Stripe, outside
 * Stripe's invoices and Checkout (decided before the transaction; see
 * billing-tool-payment).
 */
export async function onBillingToolPayment(
  context: EventContext,
): Promise<void> {
  const { workspaceId } = context;
  const charge = readCapturedCharge(objectOf(context));
  const paymentIntentId = charge?.paymentIntentId;
  if (!workspaceId || !context.billingToolPayment || !paymentIntentId) return;
  await earn(
    context,
    workspaceId,
    chargePayment({ ...charge, paymentIntentId }),
  );
  await applyEarlierTakeBacks(context, workspaceId, paymentIntentId);
}

/**
 * Invoices paid before the customer's referral was recorded (Stripe doesn't
 * promise event order, so an invoice can arrive before its checkout). Called
 * when a referral is created, so those payments still earn.
 */
export async function earnPastInvoices(
  context: EventContext,
  stripeCustomerId: string,
): Promise<void> {
  const { workspaceId } = context;
  if (!workspaceId) return;
  const earlier = await context.db
    .select({ payload: providerEvents.payload })
    .from(providerEvents)
    .where(
      and(
        eq(providerEvents.workspaceId, workspaceId),
        eq(providerEvents.livemode, context.event.livemode),
        eq(providerEvents.type, "invoice.paid"),
        isNotNull(providerEvents.processedAt),
        sql`${providerEvents.payload} -> 'data' -> 'object' ->> 'customer' = ${stripeCustomerId}`,
      ),
    )
    .orderBy(asc(providerEvents.receivedAt));
  // In the order they were paid, not received: a program paying on the
  // first payment only must pay on the real first one.
  const invoices = earlier
    .map(({ payload }) => readPaidInvoice(Event.parse(payload).data.object))
    .filter((invoice) => invoice !== null)
    .sort((a, b) => a.paidAt.getTime() - b.paidAt.getTime());
  for (const invoice of invoices) {
    await earnInvoice(context, workspaceId, invoice);
  }
}

const FAILED_REFUND = new Set(["failed", "canceled"]);

/** Which way a stored refund or dispute event moves money. */
function takeBackAction(event: { type: string; payload: unknown }) {
  const object = readMoneyTakenBack(Event.parse(event.payload).data.object);
  if (event.type.startsWith("refund.")) {
    const failed = FAILED_REFUND.has(object.status);
    return {
      kind: "refund" as const,
      object,
      action: failed ? reinstate : takeBack,
    };
  }
  const won =
    event.type === "charge.dispute.funds_reinstated" || object.status === "won";
  const lost =
    event.type === "charge.dispute.funds_withdrawn" || object.status === "lost";
  if (won) return { kind: "dispute" as const, object, action: reinstate };
  if (lost) return { kind: "dispute" as const, object, action: takeBack };
  return null;
}

/** Applies one refund or dispute event to the commission it concerns. */
async function applyTakeBack(
  context: EventContext,
  workspaceId: string,
  event: { id: string; type: string; payload: unknown },
): Promise<void> {
  const move = takeBackAction(event);
  if (!move) return;
  await move.action(context.db, {
    workspaceId,
    livemode: context.event.livemode,
    kind: move.kind,
    object: move.object,
    providerEventId: event.id,
  });
}

/** A refund was made, changed or failed, or dispute money moved. */
export async function onTakeBack(context: EventContext): Promise<void> {
  const { workspaceId } = context;
  if (workspaceId) await applyTakeBack(context, workspaceId, context.event);
}

/** Every payment known to have paid an invoice. */
async function paymentsOf(
  context: EventContext,
  workspaceId: string,
  invoiceId: string,
): Promise<string[]> {
  const rows = await context.db
    .select({ paymentIntentId: invoicePayments.stripePaymentIntentId })
    .from(invoicePayments)
    .where(
      and(
        eq(invoicePayments.workspaceId, workspaceId),
        eq(invoicePayments.livemode, context.event.livemode),
        eq(invoicePayments.stripeInvoiceId, invoiceId),
      ),
    );
  return rows.map((row) => row.paymentIntentId);
}

/** Earns on an invoice, then applies any refunds already stored for it. */
async function earnInvoice(
  context: EventContext,
  workspaceId: string,
  invoice: PaidInvoice,
): Promise<void> {
  await earn(context, workspaceId, invoice);
  for (const paymentIntentId of await paymentsOf(
    context,
    workspaceId,
    invoice.invoiceId,
  )) {
    await applyEarlierTakeBacks(context, workspaceId, paymentIntentId);
  }
}

/**
 * Refunds and disputes stored before their payment's commission existed
 * (the worker handles events in parallel, and a backlog can arrive at
 * once). Called when a commission is earned or its payment linked, so the
 * result doesn't depend on the order events were handled in.
 */
async function applyEarlierTakeBacks(
  context: EventContext,
  workspaceId: string,
  paymentIntentId: string,
): Promise<void> {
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
        eq(providerEvents.livemode, context.event.livemode),
        or(
          like(providerEvents.type, "refund.%"),
          like(providerEvents.type, "charge.dispute.%"),
        ),
        sql`${providerEvents.payload} -> 'data' -> 'object' ->> 'payment_intent' = ${paymentIntentId}`,
      ),
    )
    .orderBy(asc(providerEvents.receivedAt));
  for (const event of earlier) await applyTakeBack(context, workspaceId, event);
}
