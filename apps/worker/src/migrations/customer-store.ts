import {
  customerMigrationPayments,
  type Executor,
  type ImportedCustomer,
  importedCustomers,
  invoicePayments,
} from "@dop/db";
import { type JobQueue, jobs, transactionDb } from "@dop/queue";
import { and, eq, isNull, lt, sql } from "drizzle-orm";
import type { Payment } from "../commissions/earn.ts";

export async function stageCustomerPayment(
  tx: Executor,
  row: ImportedCustomer,
  payment: Payment,
) {
  if (
    payment.customerId !== row.stripeCustomerId ||
    !payment.customerId ||
    payment.paidAt <= row.cutoverAt
  )
    return;
  const externalId = payment.invoiceId ?? payment.paymentIntentId;
  if (!externalId) throw new Error("Payment has no stable identity");
  const values = {
    paidAt: payment.paidAt,
    payment: {
      ...payment,
      customerId: payment.customerId,
      paid: payment.paid.toString(),
      total: payment.total.toString(),
      totalExcludingTax: payment.totalExcludingTax.toString(),
      paidAt: payment.paidAt.toISOString(),
    },
  };
  await tx
    .insert(customerMigrationPayments)
    .values({
      workspaceId: row.workspaceId,
      customerId: row.id,
      externalId,
      ...values,
    })
    // A Checkout session read from Stripe's list says when it was made; the
    // event reporting it paid, read after, may be days later.
    .onConflictDoUpdate({
      target: [
        customerMigrationPayments.customerId,
        customerMigrationPayments.externalId,
      ],
      set: values,
      setWhere: sql`${isNull(customerMigrationPayments.processedAt)} and ${lt(customerMigrationPayments.paidAt, payment.paidAt)}`,
    });
}
export function linkCustomerInvoice(
  tx: Executor,
  row: ImportedCustomer,
  link: { invoiceId: string; paymentIntentId: string },
) {
  return tx
    .insert(invoicePayments)
    .values({
      workspaceId: row.workspaceId,
      livemode: row.livemode,
      stripeInvoiceId: link.invoiceId,
      stripePaymentIntentId: link.paymentIntentId,
    })
    .onConflictDoNothing()
    .returning({ id: invoicePayments.stripeInvoiceId });
}
export async function nextCustomerStep(
  tx: Executor,
  boss: JobQueue,
  row: ImportedCustomer,
  next: {
    phase: ImportedCustomer["catchupPhase"];
    cursor: string | null;
  },
) {
  const step = row.catchupStep + 1;
  await tx
    .update(importedCustomers)
    .set({
      catchupPhase: next.phase,
      catchupCursor: next.cursor,
      catchupStep: step,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(importedCustomers.id, row.id),
        eq(importedCustomers.workspaceId, row.workspaceId),
      ),
    );
  const job = await boss.send(
    jobs.migrationCustomerActivation.name,
    { customerId: row.id, step },
    { db: transactionDb(tx) },
  );
  if (!job) throw new Error("Could not queue customer catch-up");
}
