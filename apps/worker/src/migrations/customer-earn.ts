import {
  customerMigrationPayments,
  type Executor,
  type ImportedCustomer,
} from "@dop/db";
import { and, asc, eq, isNull } from "drizzle-orm";
import { earnCommission } from "../commissions/earn.ts";

export async function earnCustomerBatch(
  tx: Executor,
  row: ImportedCustomer,
  hashIp: (ip: string) => string,
) {
  if (!row.referralId) throw new Error("Customer attribution is missing");
  const items = await tx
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
    .limit(50);
  for (const item of items) {
    const payment = item.payment;
    await earnCommission(tx, {
      workspaceId: row.workspaceId,
      livemode: row.livemode,
      providerEventId: null,
      hashIp,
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
    phase: items.length === 50 ? ("earn" as const) : ("refunds" as const),
    cursor: null,
  };
}
