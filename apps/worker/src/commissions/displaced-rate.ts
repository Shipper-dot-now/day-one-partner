import { adjustedCommission, applyRate, money, reversalFor } from "@dop/core";
import {
  type Commission,
  commissions,
  type Executor,
  ledgerEntries,
  programs,
} from "@dop/db";
import { emitCommissionEvent } from "@dop/queue";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { overLimit } from "./fraud.ts";
import type { InitialPaymentHistory } from "./initial-history.ts";
import { addEntry, commissionTotals, findEntry } from "./ledger.ts";
import { supersededKey } from "./payment-order.ts";

const Stepped = z.object({
  reward: z.object({
    type: z.literal("percentage"),
    basisPoints: z.number().int(),
  }),
  initialReward: z.object({
    payments: z.number().int(),
    basisPoints: z.number().int(),
  }),
  saleId: z.string().optional(),
});

export const rateKey = (id: string) => `initial-rate:${id}`;

function verifiedSale(
  row: Commission,
  history: InitialPaymentHistory,
  saleId: string | undefined,
) {
  const matches = history.sales.filter((s) => {
    if (saleId) return s.id === saleId;
    if (row.stripeInvoiceId)
      return history.invoiceSales[row.stripeInvoiceId]?.includes(s.id);
    return (
      row.stripePaymentIntentId &&
      s.paymentIntentId === row.stripePaymentIntentId
    );
  });
  return matches.length === 1 ? matches[0] : undefined;
}

/** Compare the verified ordinal with the award under its saved rate and tier. */
function displacement(
  row: Commission,
  history: InitialPaymentHistory,
  prior: bigint,
) {
  const rule = Stepped.safeParse(row.rule).data;
  if (!rule || row.review === "rejected") return 0n;
  const sale = verifiedSale(row, history, rule.saleId);
  if (!sale) return 0n;
  const before = history.sales.filter(
    (s) => s.createdAt < sale.createdAt,
  ).length;
  const base = money(row.baseAmount, row.saleCurrency);
  const initial = applyRate(base, rule.initialReward.basisPoints).amount;
  const recurring = applyRate(base, rule.reward.basisPoints).amount;
  if (before >= rule.initialReward.payments) {
    // An introductory rate restored after delayed capture can itself be
    // displaced by a still earlier sale. Exclude hand changes from the rate.
    const current = row.amount + prior;
    return current === initial ? recurring - initial : 0n;
  }
  if (prior) return 0n;
  // A promotion needs affirmative evidence that using authorization instead
  // of capture pushed this payment past the boundary. Never guess on a tie.
  const through = history.sales.filter(
    (s) => s.createdAt <= sale.createdAt,
  ).length;
  const formerlyBefore = history.sales.filter(
    (s) =>
      (s.authorizedAt ?? s.createdAt) < (sale.authorizedAt ?? sale.createdAt),
  ).length;
  if (
    through > rule.initialReward.payments ||
    formerlyBefore < rule.initialReward.payments
  )
    return 0n;
  return row.amount === recurring ? initial - recurring : 0n;
}

export function reversedShare(
  row: Commission,
  adjustments: bigint,
  takenBack: bigint,
) {
  const earned = adjustedCommission({ earned: row.amount, adjustments });
  return reversalFor({
    commission: money(earned, row.currency),
    paid: row.paidAmount,
    refundedBefore: 0n,
    reversedBefore: 0n,
    refundedNow: takenBack,
  }).amount;
}

/** A missing earlier sale can make a settled renewal look introductory.
 * Only change settled rates when the history covers the saved sales. */
function coversAwards(rows: Commission[], history: InitialPaymentHistory) {
  const ids = new Set(history.sales.map((sale) => sale.id));
  return rows.every((row) => {
    const rule = Stepped.safeParse(row.rule).data;
    if (!rule) return true;
    if (rule.saleId) return ids.has(rule.saleId);
    // Legacy invoices have no saved charge ID. A normal renewal lookup
    // only maps the new invoice. Manual capture checks map the old ones too.
    if (row.stripeInvoiceId && !(row.stripeInvoiceId in history.invoiceSales))
      return true;
    return Boolean(verifiedSale(row, history, undefined));
  });
}

export async function correctDisplacedRates(
  db: Executor,
  rows: Commission[],
  history: InitialPaymentHistory,
  providerEventId: string | null,
) {
  const first = rows[0];
  if (!first) return 0;
  // Roll back the new award as well. A concurrent webhook can carry a
  // stale snapshot just like a daily scan, and the same job can retry.
  if (first.provider === "stripe" && !coversAwards(rows, history))
    throw new Error("Payment history omits a settled award");
  // An order built on an approximate time is no reason to change settled rates.
  if (history.sales.some((sale) => sale.approximate)) return 0;
  const previous = await db
    .select({ key: ledgerEntries.idempotencyKey, amount: ledgerEntries.amount })
    .from(ledgerEntries)
    .where(
      and(
        eq(ledgerEntries.workspaceId, first.workspaceId),
        inArray(
          ledgerEntries.idempotencyKey,
          rows.map((r) => rateKey(r.id)),
        ),
      ),
    );
  const prior = new Map(previous.map((r) => [r.key, r.amount]));
  let corrected = 0;
  for (const row of rows) {
    const originalKey = rateKey(row.id);
    const previousChange = prior.get(originalKey) ?? 0n;
    const change = displacement(row, history, previousChange);
    if (
      !change ||
      (await findEntry(db, row.workspaceId, supersededKey(row.id)))
    )
      continue;
    const key = previousChange ? `${originalKey}:displaced` : originalKey;
    if (await correctRate(db, row, { key, change, providerEventId }))
      corrected++;
  }
  return corrected;
}

async function reviewIncrease(db: Executor, row: Commission, amount: bigint) {
  const [program] = await db
    .select()
    .from(programs)
    .where(eq(programs.id, row.programId));
  if (!program) throw new Error("Missing commission program");
  const hold = overLimit(program, { amount, currency: row.currency });
  if (hold)
    await db
      .update(commissions)
      .set({ review: "held", reviewReason: hold.reason })
      .where(eq(commissions.id, row.id));
}

async function correctRate(
  db: Executor,
  row: Commission,
  input: { key: string; change: bigint; providerEventId: string | null },
) {
  const { key, change, providerEventId } = input;
  const totals = await commissionTotals(db, row.id);
  const fields = {
    workspaceId: row.workspaceId,
    affiliateId: row.affiliateId,
    commissionId: row.id,
    livemode: row.livemode,
    currency: row.currency,
    providerEventId,
  };
  const amount =
    change < -row.amount - totals.adjustments
      ? -row.amount - totals.adjustments
      : change;
  if (
    !amount ||
    !(await addEntry(db, {
      ...fields,
      kind: "adjustment",
      amount,
      idempotencyKey: key,
    }))
  )
    return false;
  // Correct the share already reversed separately so a later refund still
  // uses the full corrected reward as its base.
  const delta =
    totals.reversed -
    reversedShare(row, totals.adjustments + amount, totals.takenBack);
  if (delta)
    await addEntry(db, {
      ...fields,
      kind: "refund",
      amount: delta,
      idempotencyKey: `${key}:reversal`,
    });
  if (
    amount > 0n &&
    (row.review === "clear" || row.reviewReason === "migration_catchup")
  )
    await reviewIncrease(db, row, row.amount + totals.adjustments + amount);
  await emitCommissionEvent(db, {
    type: "commission.updated",
    change: "adjusted",
    commission: row,
  });
  return true;
}
