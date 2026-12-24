import {
  type PaidInvoice,
  readCapturedCharge,
  readInvoicePayment,
  readOneOffCheckout,
  readPaidInvoice,
} from "@dop/stripe";
import { z } from "zod";
import { existingReferral } from "../attribution/attribute-sale.ts";
import { PAYMENT_EVENTS } from "../stripe-events/billing-tool-payment.ts";
import type { EventContext } from "../stripe-events/context.ts";
import { captureTime, eventTime } from "../stripe-events/event-time.ts";
import { chargePayment, earnCommission, type Payment } from "./earn.ts";
import { pastPayments } from "./past-payments.ts";
import { applyStoredMovement, replayPayment } from "./stripe-take-back.ts";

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

function paymentScope(context: EventContext, workspaceId: string) {
  return {
    workspaceId,
    livemode: context.event.livemode,
    stripeAccountId: context.event.providerAccountId,
    includeUnassigned: true,
  };
}

/** A paid invoice: subscriptions, upgrades, renewals and invoiced sales. */
export async function onInvoicePaid(context: EventContext): Promise<void> {
  const { workspaceId } = context;
  if (!workspaceId) return;
  const invoice = readPaidInvoice(objectOf(context));
  if (!invoice) return;
  await earnInvoice(context, workspaceId, invoice);
}

/** Which invoice a payment paid (newer API versions say so separately). */
export async function onInvoicePaymentPaid(
  context: EventContext,
): Promise<void> {
  const { workspaceId } = context;
  const link = readInvoicePayment(objectOf(context));
  if (!workspaceId || !link) return;
  await replayPayment(context.db, paymentScope(context, workspaceId), link);
}

/** A paid one-off Checkout payment that created no invoice. */
export async function onCheckoutPaid(context: EventContext): Promise<void> {
  const { workspaceId } = context;
  if (!workspaceId) return;
  await earnOneOff(context, workspaceId, context.event.payload);
}

/** Earns on a one-off Checkout payment, from the event reporting it paid. */
async function earnOneOff(
  context: EventContext,
  workspaceId: string,
  payload: unknown,
): Promise<void> {
  const { object } = Event.parse(payload).data;
  const payment = readOneOffCheckout(object, eventTime(payload));
  if (!payment) return;
  await earn(context, workspaceId, { ...payment, invoiceId: null });
  await replayPayment(context.db, paymentScope(context, workspaceId), {
    invoiceId: null,
    paymentIntentId: payment.paymentIntentId,
  });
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
  if (!workspaceId || !context.billingToolPayment) return;
  if (context.billingToolPayment === "unreferred") {
    const charge = readCapturedCharge(objectOf(context));
    if (
      charge?.customerId &&
      (await existingReferral(context.db, {
        workspaceId,
        livemode: context.event.livemode,
        stripeCustomerId: charge.customerId,
        stripePaymentIntentId: null,
      }))
    )
      throw new Error("Referral arrived during capture, retry with its origin");
    return;
  }
  await earnCapture(context, workspaceId, context.event);
}

async function earnCapture(
  context: EventContext,
  workspaceId: string,
  event: { type: string; payload: unknown },
) {
  const charge = readCapturedCharge(Event.parse(event.payload).data.object);
  if (charge && event.type === "charge.captured")
    charge.paidAt = captureTime(event.payload);
  if (!charge?.paymentIntentId) return;
  const { paymentIntentId } = charge;
  await earn(
    context,
    workspaceId,
    chargePayment({ ...charge, paymentIntentId }),
  );
  await replayPayment(context.db, paymentScope(context, workspaceId), {
    invoiceId: null,
    paymentIntentId,
  });
}

export async function earnPastPayments(
  context: EventContext,
  stripeCustomerId: string,
) {
  const { workspaceId } = context;
  if (!workspaceId) return;
  const payments = await pastPayments(context, stripeCustomerId);
  for (const { type, payload } of payments) {
    if (type === "invoice.paid") {
      const invoice = readPaidInvoice(Event.parse(payload).data.object);
      if (invoice) await earnInvoice(context, workspaceId, invoice);
    } else if (PAYMENT_EVENTS.has(type)) {
      await earnCapture(context, workspaceId, { type, payload });
    } else {
      await earnOneOff(context, workspaceId, payload);
    }
  }
}

/** A refund was made, changed or failed, or dispute money moved. */
export async function onTakeBack(context: EventContext): Promise<void> {
  const { workspaceId } = context;
  if (workspaceId)
    await applyStoredMovement(
      context.db,
      paymentScope(context, workspaceId),
      context.event,
    );
}

/** Earns on an invoice, then applies any refunds already stored for it. */
async function earnInvoice(
  context: EventContext,
  workspaceId: string,
  invoice: PaidInvoice,
): Promise<void> {
  await earn(context, workspaceId, invoice);
  await replayPayment(context.db, paymentScope(context, workspaceId), invoice);
}
