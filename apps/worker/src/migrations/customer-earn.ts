import {
  customerMigrationPayments,
  type Executor,
  type ImportedCustomer,
} from "@dop/db";
import { and, asc, eq, isNull } from "drizzle-orm";
import { earnCommission } from "../commissions/earn.ts";
import type { InitialPaymentHistory } from "../commissions/initial-history.ts";

export const EARN_BATCH = 50;

/** The next staged payments to earn, oldest first. */
export function pendingCustomerPayments(db: Executor, row: ImportedCustomer) {
  return db
    .select()
    .from(customerMigrationPayments)
    .where(
      and(
        eq(customerMigrationPayments.workspaceId, row.workspaceId),
        eq(customerMigrationPayments.customerId, row.id),
        isNull(customerMigrationPayments.processedAt),
      ),
    )
    .orderBy(
      asc(customerMigrationPayments.paidAt),
      asc(customerMigrationPayments.externalId),
    )
    .limit(EARN_BATCH);
}

export async function earnCustomerBatch(
  tx: Executor,
  row: ImportedCustomer,
  input: {
    hashIp: (ip: string) => string;
    /** Verified sale history, required when the program has an initial rate. */
    initialPaymentHistory: InitialPaymentHistory | undefined;
  },
) {
  if (!row.referralId) throw new Error("Customer attribution is missing");
  const items = await pendingCustomerPayments(tx, row);
  for (const item of items) {
    const payment = item.payment;
    await earnCommission(tx, {
      workspaceId: row.workspaceId,
      livemode: row.livemode,
      providerEventId: null,
      hashIp: input.hashIp,
      initialPaymentHistory: input.initialPaymentHistory,
      migrationReferralId: row.referralId,
      payment: {
        ...payment,
        paid: BigInt(payment.paid),
        total: BigInt(payment.total),
        totalExcludingTax: BigInt(payment.totalExcludingTax),
        paidAt: new Date(payment.paidAt),
      },
    });
    await tx
      .update(customerMigrationPayments)
      .set({ processedAt: new Date() })
      .where(
        and(
          eq(customerMigrationPayments.id, item.id),
          eq(customerMigrationPayments.workspaceId, row.workspaceId),
        ),
      );
  }
  return {
    phase:
      items.length === EARN_BATCH ? ("earn" as const) : ("refunds" as const),
    cursor: null,
  };
}
