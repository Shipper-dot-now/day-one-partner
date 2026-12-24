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
  readInvoicePayment,
  readOneOffCheckout,
  readPaidInvoice,
} from "@dop/stripe";
import { and, asc, eq, gt, inArray, isNull, like, or } from "drizzle-orm";
import { z } from "zod";
import { eventTime } from "../stripe-events/event-time.ts";
import { customerAdjustment } from "./customer-adjust.ts";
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

export async function customerEvents(tx: Executor, row: ImportedCustomer) {
  const page = await tx
    .select()
    .from(providerEvents)
    .where(
      and(
        eq(providerEvents.provider, "stripe"),
        eq(providerEvents.providerAccountId, row.stripeAccountId ?? ""),
        eq(providerEvents.livemode, row.livemode),
        or(
          eq(providerEvents.workspaceId, row.workspaceId),
          isNull(providerEvents.workspaceId),
        ),
        or(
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
  for (const event of page) await applyCustomerEvent(tx, row, event);
  if (page.length)
    return { phase: "events" as const, cursor: page.at(-1)?.id ?? null };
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
  event: { type: string; payload: unknown },
) {
  const raw = Event.parse(event.payload).data.object;
  if (event.type === "invoice_payment.paid") {
    const link = readInvoicePayment(raw);
    if (link) await linkCustomerInvoice(tx, row, link);
  } else if (event.type === "invoice.paid") {
    const payment = readPaidInvoice(raw);
    if (payment) await stageCustomerPayment(tx, row, payment);
  } else if (
    [
      "checkout.session.completed",
      "checkout.session.async_payment_succeeded",
    ].includes(event.type)
  ) {
    const payment = readOneOffCheckout(raw, eventTime(event.payload));
    if (payment)
      await stageCustomerPayment(tx, row, { ...payment, invoiceId: null });
  } else if (event.type.startsWith("refund."))
    await customerAdjustment(tx, row, "refund", raw);
  else if (event.type.startsWith("charge.dispute."))
    await customerAdjustment(tx, row, "dispute", raw);
}
