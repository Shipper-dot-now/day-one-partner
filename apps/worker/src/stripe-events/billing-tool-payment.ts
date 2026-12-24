import {
  type Database,
  invoicePayments,
  type ProviderEvent,
  providerEvents,
  referrals,
  stripeConnections,
} from "@dop/db";
import { paymentOrigin, readCapturedCharge, type Stripe } from "@dop/stripe";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
  existingReferral,
  findCredit,
  type SaleInput,
} from "../attribution/attribute-sale.ts";
import { precedesCredit } from "../attribution/referral-order.ts";
import { customerOfEvent } from "./references.ts";

/** Events for a payment that took money, however it was billed. */
export const PAYMENT_EVENTS = new Set(["charge.succeeded", "charge.captured"]);

const Event = z.object({ data: z.object({ object: z.unknown() }) });

/**
 * Whether the event's payment was made by a billing tool charging through
 * Stripe (Chargebee, say), outside Stripe's invoices and Checkout, for a
 * referred customer: then the payment itself earns. Worked out before the
 * event's transaction, as it may ask Stripe; only referred customers'
 * payments are looked up.
 */
export async function resolveBillingToolPayment(input: {
  db: Database;
  event: ProviderEvent;
  stripeFor?: ((connectionId: string) => Promise<Stripe>) | undefined;
}): Promise<boolean | "unreferred"> {
  const { db, event } = input;
  if (!PAYMENT_EVENTS.has(event.type) || !event.providerAccountId) return false;
  const charge = readCapturedCharge(Event.parse(event.payload).data.object);
  if (!charge?.paymentIntentId || !charge.customerId || charge.invoiceId)
    return false;
  const [owner] = await db
    .select({
      connectionId: stripeConnections.id,
      workspaceId: stripeConnections.workspaceId,
    })
    .from(stripeConnections)
    .innerJoin(
      referrals,
      and(
        eq(referrals.workspaceId, stripeConnections.workspaceId),
        eq(referrals.livemode, event.livemode),
        eq(referrals.stripeCustomerId, charge.customerId),
      ),
    )
    .where(
      and(
        eq(stripeConnections.stripeAccountId, event.providerAccountId),
        eq(stripeConnections.livemode, event.livemode),
        eq(stripeConnections.status, "active"),
      ),
    )
    .limit(1);
  if (!owner) return "unreferred";
  return isStandalone(
    { db, ...owner, livemode: event.livemode, stripeFor: input.stripeFor },
    charge.paymentIntentId,
  );
}

export async function isStandalone(
  input: {
    db: Database;
    workspaceId: string;
    livemode: boolean;
    connectionId: string;
    stripeFor: ((connectionId: string) => Promise<Stripe>) | undefined;
  },
  paymentIntentId: string,
) {
  const { db, workspaceId, livemode } = input;
  const [invoiced] = await db
    .select({ invoiceId: invoicePayments.stripeInvoiceId })
    .from(invoicePayments)
    .where(
      and(
        eq(invoicePayments.workspaceId, workspaceId),
        eq(invoicePayments.livemode, livemode),
        eq(invoicePayments.stripePaymentIntentId, paymentIntentId),
      ),
    )
    .limit(1);
  if (invoiced) return false;
  if (!input.stripeFor)
    throw new Error(
      "Stripe access is required to tell a billing tool's payment from an invoice's",
    );
  const stripe = await input.stripeFor(input.connectionId);
  const origin = await paymentOrigin(stripe, paymentIntentId);
  return origin.made === "payment";
}

/** Classify stored payments before taking the money lock, only for a new credit. */
export async function classifyPastCharges(input: {
  db: Database;
  event: ProviderEvent;
  sale: SaleInput;
  connectionId: string;
  stripeFor: ((connectionId: string) => Promise<Stripe>) | undefined;
}) {
  const { db, sale, event, stripeFor } = input;
  if (!sale.stripeCustomerId || !event.providerAccountId) return;
  const existing = await existingReferral(db, sale);
  if (existing && !(await precedesCredit(db, existing, sale))) return;
  const rows = await db
    .select({ payload: providerEvents.payload })
    .from(providerEvents)
    .where(
      and(
        eq(providerEvents.workspaceId, sale.workspaceId),
        eq(providerEvents.providerAccountId, event.providerAccountId),
        eq(providerEvents.provider, "stripe"),
        eq(providerEvents.livemode, sale.livemode),
        inArray(providerEvents.type, [...PAYMENT_EVENTS]),
        isNotNull(providerEvents.processedAt),
        sql`${customerOfEvent} = ${sale.stripeCustomerId}`,
      ),
    );
  if (!rows.length || !(await findCredit(db, sale))) return;
  const origins = new Map<string, boolean>();
  for (const row of rows) {
    const charge = readCapturedCharge(Event.parse(row.payload).data.object);
    const id = charge?.paymentIntentId;
    if (!id || charge.invoiceId || origins.has(id)) continue;
    origins.set(
      id,
      await isStandalone(
        {
          db,
          workspaceId: sale.workspaceId,
          livemode: sale.livemode,
          connectionId: input.connectionId,
          stripeFor,
        },
        id,
      ),
    );
  }
  return origins;
}
