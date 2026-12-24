import {
  commissionExclusions,
  commissions,
  type Executor,
  type ProviderEvent,
  providerEvents,
  type Referral,
} from "@dop/db";
import { readPaddlePayment, readPolarPayment } from "@dop/providers";
import { readCapturedCharge, readOneOffCheckout } from "@dop/stripe";
import { and, asc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { supersede } from "../commissions/payment-order.ts";
import { eventTime } from "../stripe-events/event-time.ts";
import { customerOfEvent } from "../stripe-events/references.ts";
import type { SaleInput } from "./attribute-sale.ts";
import { explicitCredit } from "./explicit-credit.ts";

const Envelope = z.object({ data: z.unknown() });
const StripeData = z.object({ object: z.unknown() });
// A draft can predate payment by weeks. Creation alone proves no priority.
const PaidInvoice = z.object({
  status: z.literal("paid").nullish(),
  amount_paid: z.number().int().positive(),
  status_transitions: z.object({ paid_at: z.number().int() }),
});
export const PaidSession = z.object({
  payment_status: z.literal("paid"),
  amount_total: z.number().int().positive(),
});

/** Compare payment dates, never click ages or worker processing times. */
export function saleTime(event: ProviderEvent): Date | null {
  const { data } = Envelope.parse(event.payload);
  if (event.provider === "paddle")
    return readPaddlePayment(data)?.paidAt ?? null;
  if (event.provider === "polar") return readPolarPayment(data)?.paidAt ?? null;
  const { object } = StripeData.parse(data);
  if (event.type === "invoice.paid") {
    const invoice = PaidInvoice.safeParse(object).data;
    return invoice ? new Date(invoice.status_transitions.paid_at * 1000) : null;
  }
  if (
    event.type.startsWith("checkout.session.") &&
    PaidSession.safeParse(object).success
  )
    return eventTime(event.payload);
  return null;
}

export async function precedesCredit(
  db: Executor,
  existing: Referral,
  sale: SaleInput,
) {
  if (
    !sale.paidAt ||
    !existing.providerEventId ||
    existing.source === "import" ||
    existing.source === "manual" ||
    existing.importedCutoverAt
  )
    return false;
  const [event] = await db
    .select()
    .from(providerEvents)
    .where(
      and(
        eq(providerEvents.id, existing.providerEventId),
        eq(providerEvents.workspaceId, sale.workspaceId),
        eq(providerEvents.livemode, sale.livemode),
        eq(providerEvents.provider, existing.provider),
        sale.promotion?.stripeAccountId
          ? eq(providerEvents.providerAccountId, sale.promotion.stripeAccountId)
          : undefined,
      ),
    );
  if (!event) return false;
  const previous = saleTime(event);
  const sameInvoice =
    sale.stripeInvoiceId && sale.stripeInvoiceId === invoiceOf(event);
  // A Checkout and its invoice are one sale even if Stripe dated the
  // invoice first. Its email cannot displace the explicit Checkout.
  if (sameInvoice && existing.source === "checkout") return false;
  if (previous && !sameInvoice) return sale.paidAt < previous;
  if (existing.source !== "signup" || existing.provider !== "stripe")
    return false;
  if (!(await explicitCredit(db, sale))) return false;
  return firstSignupSale(db, existing, sale);
}

const InvoiceReference = z.object({
  id: z.string().optional(),
  invoice: z.union([z.string(), z.object({ id: z.string() })]).nullish(),
});

function invoiceOf(event: ProviderEvent) {
  const { object } = StripeData.parse(Envelope.parse(event.payload).data);
  const { id, invoice } = InvoiceReference.parse(object);
  if (event.type === "invoice.paid") return id;
  return typeof invoice === "string" ? invoice : invoice?.id;
}

/** A customer email alone has no payment date. A prior purchase can
 * still be final, including a refund, rejection or daily repair. */
async function firstSignupSale(
  db: Executor,
  existing: Referral,
  sale: SaleInput,
) {
  const [first] = await db
    .select({
      paidAt: commissions.paidAt,
      invoice: commissions.stripeInvoiceId,
    })
    .from(commissions)
    .where(
      and(
        eq(commissions.referralId, existing.id),
        isNull(commissions.reassignedAt),
      ),
    )
    .orderBy(asc(commissions.paidAt))
    .limit(1);
  if (
    first &&
    !(sale.stripeInvoiceId && first.invoice === sale.stripeInvoiceId) &&
    first.paidAt <= sale.at
  )
    return false;
  if (!sale.stripeCustomerId) return false;
  const excluded = await db
    .select({ key: commissionExclusions.paymentKey })
    .from(commissionExclusions)
    .where(
      and(
        eq(commissionExclusions.referralId, existing.id),
        eq(commissionExclusions.affiliateId, existing.affiliateId),
      ),
    );
  // A paid Checkout can precede its invoice. A processed invoice can
  // also be the only evidence of a decision made before exclusions were
  // stored. An undated exclusion must stay final unless we can match it
  // to this sale or a later payment.
  const unresolved = new Set(excluded.map(({ key }) => key));
  const events = await db
    .select()
    .from(providerEvents)
    .where(
      and(
        eq(providerEvents.workspaceId, sale.workspaceId),
        eq(providerEvents.livemode, sale.livemode),
        eq(providerEvents.provider, "stripe"),
        eq(
          providerEvents.providerAccountId,
          sale.promotion?.stripeAccountId ?? "",
        ),
        inArray(providerEvents.type, [
          "checkout.session.completed",
          "checkout.session.async_payment_succeeded",
          "invoice.paid",
          ...(excluded.length || sale.pastCharges?.size
            ? ["charge.succeeded", "charge.captured"]
            : []),
        ]),
        isNotNull(providerEvents.processedAt),
        sql`${customerOfEvent} = ${sale.stripeCustomerId}`,
      ),
    );
  for (const event of events) {
    const payment = signupPayment(event, sale);
    if (!payment) continue;
    if (!payment.same && payment.at <= sale.at) return false;
    if (payment.key) unresolved.delete(payment.key);
  }
  return unresolved.size === 0;
}

function signupPayment(event: ProviderEvent, sale: SaleInput) {
  const { object } = StripeData.parse(Envelope.parse(event.payload).data);
  if (event.type.startsWith("charge."))
    return signupCharge(object, event, sale);
  const at = saleTime(event);
  if (!at) return null;
  const invoice = invoiceOf(event);
  const same = Boolean(invoice && invoice === sale.stripeInvoiceId);
  if (event.type === "invoice.paid")
    return { at, same, key: invoice ? `invoice:${invoice}` : null };
  const payment = readOneOffCheckout(object, at);
  return {
    at,
    same,
    key: payment ? `payment:${payment.paymentIntentId}` : null,
  };
}

function signupCharge(object: unknown, event: ProviderEvent, sale: SaleInput) {
  const charge = readCapturedCharge(object);
  if (!charge?.paymentIntentId || charge.invoiceId || charge.amount <= 0n)
    return null;
  const at =
    event.type === "charge.captured" ? eventTime(event.payload) : charge.paidAt;
  // A charge can belong to this Checkout. Only a verified standalone
  // charge proves a separate purchase. A later payment can still date
  // an existing exclusion by its exact payment key during preflight.
  if (!at || (at <= sale.at && !sale.pastCharges?.get(charge.paymentIntentId)))
    return null;
  return { at, same: false, key: `payment:${charge.paymentIntentId}` };
}

/** Preserve the old award and all its ledger entries. Only the replacement
 * is eligible for subsequent refunds and counts toward the new duration. */
export async function retireAwards(
  db: Executor,
  referral: Referral,
  providerEventId: string,
) {
  const rows = await db
    .update(commissions)
    .set({
      reassignedAt: new Date(),
      earnedNotifiedAt: sql`coalesce(${commissions.earnedNotifiedAt},now())`,
    })
    .where(
      and(
        eq(commissions.referralId, referral.id),
        isNull(commissions.reassignedAt),
        ne(commissions.review, "rejected"),
      ),
    )
    .returning();
  await supersede(db, { commissions: rows, providerEventId });
  return rows;
}
