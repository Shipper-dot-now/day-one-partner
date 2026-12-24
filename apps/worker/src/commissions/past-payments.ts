import { providerEvents } from "@dop/db";
import {
  readCapturedCharge,
  readOneOffCheckout,
  readPaidInvoice,
} from "@dop/stripe";
import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { PAYMENT_EVENTS } from "../stripe-events/billing-tool-payment.ts";
import type { EventContext } from "../stripe-events/context.ts";
import { captureTime, eventTime } from "../stripe-events/event-time.ts";
import { customerOfEvent } from "../stripe-events/references.ts";

const Event = z.object({ data: z.object({ object: z.unknown() }) });

/** The events a customer's own payments earn from, one-off ones included. */
const PAYMENT_TYPES = [
  ...PAYMENT_EVENTS,
  "invoice.paid",
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
];

/** When an event's payment was made; null if it reports none that earns. */
function paidAtOf(
  context: EventContext,
  event: { type: string; payload: unknown },
): Date | null {
  const { object } = Event.parse(event.payload).data;
  if (PAYMENT_EVENTS.has(event.type)) {
    const charge = readCapturedCharge(object);
    if (!charge?.paymentIntentId || charge.invoiceId) return null;
    const standalone = context.pastCharges?.get(charge.paymentIntentId);
    if (standalone === undefined)
      throw new Error(
        "Capture arrived during attribution, retry with its origin",
      );
    if (!standalone) return null;
    return event.type === "charge.captured"
      ? captureTime(event.payload)
      : charge.paidAt;
  }
  const payment =
    event.type === "invoice.paid"
      ? readPaidInvoice(object)
      : readOneOffCheckout(object, eventTime(event.payload));
  return payment?.paidAt ?? null;
}

/**
 * Payments made before the customer's referral was recorded (Stripe doesn't
 * promise event order, so an invoice or a one-off Checkout payment can
 * arrive before the event that says who referred its customer). Called when
 * a referral is created, so those payments still earn.
 */
export async function pastPayments(
  context: EventContext,
  stripeCustomerId: string,
) {
  const { workspaceId } = context;
  if (!workspaceId) return [];
  const earlier = await context.db
    .select({ type: providerEvents.type, payload: providerEvents.payload })
    .from(providerEvents)
    .where(
      and(
        eq(providerEvents.workspaceId, workspaceId),
        eq(providerEvents.livemode, context.event.livemode),
        eq(providerEvents.provider, "stripe"),
        eq(
          providerEvents.providerAccountId,
          context.event.providerAccountId ?? "",
        ),
        inArray(providerEvents.type, PAYMENT_TYPES),
        isNotNull(providerEvents.processedAt),
        sql`${customerOfEvent} = ${stripeCustomerId}`,
      ),
    )
    .orderBy(asc(providerEvents.receivedAt));
  // The event being handled may be a payment too: it takes its own place.
  if (PAYMENT_TYPES.includes(context.event.type)) earlier.push(context.event);
  // In the order they were paid, not received: a program paying on the
  // first payment only must pay on the real first one.
  return earlier
    .flatMap((event) => {
      const paidAt = paidAtOf(context, event);
      return paidAt ? [{ ...event, paidAt }] : [];
    })
    .sort((a, b) => a.paidAt.getTime() - b.paidAt.getTime());
}
