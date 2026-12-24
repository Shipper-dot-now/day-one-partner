import {
  commissions,
  customerMigrationPayments,
  type Executor,
  type ImportedCustomer,
  importedCustomers,
  providerEvents,
  referrals,
} from "@dop/db";
import { emitCommissionEvent } from "@dop/queue";
import {
  readCapturedCharge,
  readInvoicePayment,
  readOneOffCheckout,
  readPaidInvoice,
} from "@dop/stripe";
import { and, asc, eq, gt, inArray, isNull, like, or, sql } from "drizzle-orm";
import { z } from "zod";
import { chargePayment } from "../commissions/earn.ts";
import {
  isStandalone,
  PAYMENT_EVENTS,
} from "../stripe-events/billing-tool-payment.ts";
import { captureTime, eventTime } from "../stripe-events/event-time.ts";
import {
  customerOfEvent,
  storedTakeBacks,
  stripeEventScope,
} from "../stripe-events/references.ts";
import { customerAdjustment } from "./customer-adjust.ts";
import type { CustomerActivationDeps } from "./customer-context.ts";
import { linkCustomerInvoice, stageCustomerPayment } from "./customer-store.ts";

const Event = z.object({
  data: z.object({ object: z.record(z.string(), z.unknown()) }),
});
/** The customer's catch-up is done: its held commissions count as usual. */
async function clearCatchupHolds(
  tx: Executor,
  customer: { workspaceId: string; referralId: string },
) {
  const cleared = await tx
    .update(commissions)
    .set({ review: "clear", reviewReason: null })
    .where(
      and(
        eq(commissions.workspaceId, customer.workspaceId),
        eq(commissions.referralId, customer.referralId),
        eq(commissions.review, "held"),
        eq(commissions.reviewReason, "migration_catchup"),
      ),
    )
    .returning();
  for (const commission of cleared) {
    await emitCommissionEvent(tx, {
      type: "commission.updated",
      change: "catchup_cleared",
      commission,
    });
  }
}

function eventPage(tx: Executor, row: ImportedCustomer) {
  return tx
    .select()
    .from(providerEvents)
    .where(
      and(
        stripeEventScope({ ...row, includeUnassigned: true }),
        or(
          and(
            inArray(providerEvents.type, [...PAYMENT_EVENTS]),
            sql`${customerOfEvent} = ${row.stripeCustomerId}`,
          ),
          inArray(providerEvents.type, [
            "invoice.paid",
            "invoice_payment.paid",
            "checkout.session.completed",
            "checkout.session.async_payment_succeeded",
          ]),
          like(providerEvents.type, "refund.%"),
          like(providerEvents.type, "charge.dispute.%"),
        ),
        row.catchupCursor
          ? gt(providerEvents.id, row.catchupCursor)
          : undefined,
      ),
    )
    .orderBy(asc(providerEvents.id))
    .limit(100);
}

export async function activationCaptures(
  deps: CustomerActivationDeps,
  row: ImportedCustomer,
  connectionId: string,
) {
  const origins = new Map<string, boolean>();
  for (const event of await eventPage(deps.db, row)) {
    const payment = storedCapture(event);
    if (
      !payment ||
      payment.paidAt <= row.cutoverAt ||
      origins.has(payment.paymentIntentId)
    )
      continue;
    origins.set(
      payment.paymentIntentId,
      await isStandalone(
        {
          db: deps.db,
          workspaceId: row.workspaceId,
          livemode: row.livemode,
          connectionId,
          stripeFor: deps.stripeFor,
        },
        payment.paymentIntentId,
      ),
    );
  }
  return origins;
}

function storedCapture(event: { type: string; payload: unknown }) {
  if (!PAYMENT_EVENTS.has(event.type)) return;
  const charge = readCapturedCharge(Event.parse(event.payload).data.object);
  if (!charge?.paymentIntentId || charge.invoiceId) return;
  if (event.type === "charge.captured")
    charge.paidAt = captureTime(event.payload);
  return { ...charge, paymentIntentId: charge.paymentIntentId };
}

export async function customerEvents(
  tx: Executor,
  row: ImportedCustomer,
  origins: Map<string, boolean>,
) {
  const page = await eventPage(tx, row);
  for (const event of page) {
    const charge = storedCapture(event);
    if (!charge) {
      // A late link may make a previously unrelated listing relevant.
      if (await applyCustomerEvent(tx, row, event))
        return { phase: "refunds" as const, cursor: null };
      continue;
    }
    if (charge.paidAt <= row.cutoverAt) continue;
    const standalone = origins.get(charge.paymentIntentId);
    if (standalone === undefined)
      throw new Error(
        "Capture arrived during activation, retry with its origin",
      );
    if (standalone) await stageCustomerPayment(tx, row, chargePayment(charge));
  }
  if (page.length)
    return { phase: "events" as const, cursor: page.at(-1)?.id ?? null };
  return finishPass(tx, row);
}

async function finishPass(tx: Executor, row: ImportedCustomer) {
  const [pending] = await tx
    .select({ id: customerMigrationPayments.id })
    .from(customerMigrationPayments)
    .where(
      and(
        eq(customerMigrationPayments.workspaceId, row.workspaceId),
        eq(customerMigrationPayments.customerId, row.id),
        isNull(customerMigrationPayments.processedAt),
      ),
    )
    .limit(1);
  if (pending) return { phase: "earn" as const, cursor: null };
  if (!row.referralId) throw new Error("Customer attribution is missing");
  await clearCatchupHolds(tx, {
    workspaceId: row.workspaceId,
    referralId: row.referralId,
  });
  await tx
    .update(referrals)
    .set({ importedActivationReady: true })
    .where(
      and(
        eq(referrals.id, row.referralId),
        eq(referrals.workspaceId, row.workspaceId),
      ),
    );
  await tx
    .update(importedCustomers)
    .set({
      activationStatus: "active",
      catchupPhase: "complete",
      activationError: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(importedCustomers.id, row.id),
        eq(importedCustomers.workspaceId, row.workspaceId),
      ),
    );
  return null;
}

async function applyCustomerEvent(
  tx: Executor,
  row: ImportedCustomer,
  event: { id: string; type: string; payload: unknown },
) {
  const raw = Event.parse(event.payload).data.object;
  if (event.type === "invoice_payment.paid") {
    const link = readInvoicePayment(raw);
    if (link) return linkAndReplay(tx, row, link);
  } else if (event.type === "invoice.paid") {
    const payment = readPaidInvoice(raw);
    if (payment && payment.customerId === row.stripeCustomerId) {
      await stageCustomerPayment(tx, row, payment);
      if (payment.paymentIntentId)
        return linkAndReplay(tx, row, {
          invoiceId: payment.invoiceId,
          paymentIntentId: payment.paymentIntentId,
        });
    }
  } else if (
    [
      "checkout.session.completed",
      "checkout.session.async_payment_succeeded",
    ].includes(event.type)
  ) {
    const payment = readOneOffCheckout(raw, eventTime(event.payload));
    if (payment)
      await stageCustomerPayment(tx, row, { ...payment, invoiceId: null });
  } else if (
    event.type.startsWith("refund.") ||
    event.type.startsWith("charge.dispute.")
  ) {
    await customerAdjustment(tx, row, event);
  }
}

// A link can appear after its withdrawal on the last pass through the pages.
async function linkAndReplay(
  tx: Executor,
  row: ImportedCustomer,
  link: { invoiceId: string; paymentIntentId: string },
) {
  const added = await linkCustomerInvoice(tx, row, link);
  if (!added.length) return;
  const earlier = await storedTakeBacks(
    tx,
    {
      workspaceId: row.workspaceId,
      livemode: row.livemode,
      stripeAccountId: row.stripeAccountId,
      includeUnassigned: true,
    },
    link.paymentIntentId,
  );
  for (const event of earlier) await customerAdjustment(tx, row, event);
  if (!row.referralId) return false;
  const [earned] = await tx
    .select({ id: commissions.id })
    .from(commissions)
    .where(
      and(
        eq(commissions.workspaceId, row.workspaceId),
        eq(commissions.livemode, row.livemode),
        eq(commissions.referralId, row.referralId),
        eq(commissions.stripeInvoiceId, link.invoiceId),
        isNull(commissions.reassignedAt),
      ),
    )
    .limit(1);
  return Boolean(earned);
}
