import {
  money,
  type PayoutFile,
  type PayoutFileFormat,
  payoutFile,
} from "@dop/core";
import {
  type Database,
  type Executor,
  ledgerBalances,
  lockWorkspaceMoney,
  organization,
  payoutBatches,
  payouts,
} from "@dop/db";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";

export type ExportResult =
  | { ok: true; file: PayoutFile }
  | { ok: false; reason: "stale_payout"; problems: string[] }
  | { ok: false; reason: "not_found" | "too_many" };

/**
 * One currency of a batch as a file. PayPal and Wise files are uploaded to
 * send money, so they hold only payouts still waiting: downloading one
 * again after paying some can't pay anyone twice. The plain CSV is the
 * record, and keeps paid payouts too. Cancelled ones are always left out.
 */
export function exportPayoutBatch(
  db: Database,
  input: ExportInput,
): Promise<ExportResult> {
  return db.transaction(async (tx) => {
    await lockWorkspaceMoney(tx, input.workspaceId);
    return buildFile(tx, input);
  });
}

type ExportInput = {
  workspaceId: string;
  livemode: boolean;
  batchId: string;
  format: PayoutFileFormat;
  currency: string;
};

async function buildFile(
  db: Executor,
  input: ExportInput,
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
  const pending = rows.filter(
    (row) =>
      row.status === "pending" &&
      (input.format === "csv" || row.method === input.format),
  );
  if (pending.length) {
    const balances = await ledgerBalances(db, { ...input, now: new Date() });
    const due = new Map(
      balances
        .filter((b) => b.currency === input.currency)
        .map((b) => [b.affiliateId, b.due]),
    );
    const problems = pending
      .filter((row) => row.amount > (due.get(row.affiliateId) ?? 0n))
      .map(
        (row) =>
          `Payout ${row.id} for ${row.recipientEmail} exceeds the current balance. If unsent, cancel it and create a new batch. If already sent, mark it paid.`,
      );
    if (problems.length) return { ok: false, reason: "stale_payout", problems };
  }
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
    // The company may pay from this file, so these are never also sent
    // through a connected account (see requestPayoutSend).
    if (input.format !== "csv" && rows.length)
      await db
        .update(payouts)
        .set({ exportedAt: new Date() })
        .where(
          inArray(
            payouts.id,
            rows.map((row) => row.id),
          ),
        );
    return { ok: true, file };
  } catch (error) {
    if (error instanceof RangeError) return { ok: false, reason: "too_many" };
    throw error;
  }
}
