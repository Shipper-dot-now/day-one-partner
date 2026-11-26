import {
  money,
  type PayoutFile,
  type PayoutFileFormat,
  payoutFile,
} from "@dop/core";
import { type Database, organization, payoutBatches, payouts } from "@dop/db";
import { and, eq, isNull, ne } from "drizzle-orm";

export type ExportResult =
  | { ok: true; file: PayoutFile }
  | { ok: false; reason: "not_found" | "too_many" };

/**
 * One currency of a batch as a file. PayPal and Wise files are uploaded to
 * send money, so they hold only payouts still waiting: downloading one
 * again after paying some can't pay anyone twice. The plain CSV is the
 * record, and keeps paid payouts too. Cancelled ones are always left out.
 */
export async function exportPayoutBatch(
  db: Database,
  input: {
    workspaceId: string;
    livemode: boolean;
    batchId: string;
    format: PayoutFileFormat;
    currency: string;
  },
): Promise<ExportResult> {
  const [batch] = await db
    .select({ createdAt: payoutBatches.createdAt, company: organization.name })
    .from(payoutBatches)
    .innerJoin(organization, eq(organization.id, payoutBatches.workspaceId))
    .where(
      and(
        eq(payoutBatches.id, input.batchId),
        eq(payoutBatches.workspaceId, input.workspaceId),
        eq(payoutBatches.livemode, input.livemode),
      ),
    );
  if (!batch) return { ok: false, reason: "not_found" };
  const rows = await db
    .select()
    .from(payouts)
    .where(
      and(
        eq(payouts.batchId, input.batchId),
        eq(payouts.currency, input.currency),
        input.format === "csv"
          ? ne(payouts.status, "cancelled")
          : and(
              eq(payouts.status, "pending"),
              // Being sent through PayPal or Wise already: never in a file
              // the company could pay again.
              isNull(payouts.sendRequestedAt),
            ),
      ),
    )
    .orderBy(payouts.recipientName, payouts.id);
  if (rows.length === 0) return { ok: false, reason: "not_found" };
  try {
    const file = payoutFile({
      format: input.format,
      currency: input.currency,
      note: `Affiliate commissions from ${batch.company}`,
      date: batch.createdAt.toISOString().slice(0, 10),
      lines: rows.map((row) => ({
        id: row.id,
        method: row.method,
        recipientName: row.recipientName,
        recipientEmail: row.recipientEmail,
        amount: money(row.amount, row.currency),
      })),
    });
    return { ok: true, file };
  } catch (error) {
    if (error instanceof RangeError) return { ok: false, reason: "too_many" };
    throw error;
  }
}
