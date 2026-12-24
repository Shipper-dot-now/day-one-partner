import {
  adjustedCommission,
  type CommissionChange,
  money,
  reversalFor,
} from "@dop/core";
import {
  type Commission,
  commissions,
  type Executor,
  invoicePayments,
  lockWorkspaceMoney,
  type PaymentProvider,
} from "@dop/db";
import { emitCommissionEvent } from "@dop/queue";
import type { MoneyTakenBack } from "@dop/stripe";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { reversedShare } from "./displaced-rate.ts";
import {
  addEntry,
  adjustedSince,
  commissionTotals,
  findEntry,
} from "./ledger.ts";
import { supersededKey } from "./payment-order.ts";

export type TakeBackInput = {
  workspaceId: string;
  livemode: boolean;
  /** A refund, or the money a dispute withdrew. */
  kind: "refund" | "dispute";
  object: MoneyTakenBack;
  /**
   * For Paddle and Polar: the transaction or order the money came from
   * (object.paymentIntentId is then null).
   */
  providerPayment?: { provider: PaymentProvider; paymentId: string };
  providerEventId: string | null;
};

/** The ledger key for a take-back or its reinstatement, once per object. */
async function keyOf(
  db: Executor,
  input: TakeBackInput,
  kind: string,
  commission: Commission,
) {
  const key = `${kind}:${input.object.id}`;
  const original = input.providerPayment
    ? `${input.providerPayment.provider}:${key}`
    : key;
  const entry = await findEntry(db, input.workspaceId, original);
  if (!entry?.commissionId || entry.commissionId === commission.id)
    return original;
  const [prior] = await db
    .select({ reassignedAt: commissions.reassignedAt })
    .from(commissions)
    .where(eq(commissions.id, entry.commissionId));
  return prior?.reassignedAt || entry.livemode !== commission.livemode
    ? `${original}:${commission.id}`
    : original;
}

export type TakeBackOutcome =
  | "reversed"
  | "reinstated"
  | "already_done"
  | "no_commission"
  | "nothing_to_reinstate";

const reinstatedKind = {
  refund: "refund_reversed",
  dispute: "dispute_reinstated",
} as const;

/** Lock the standalone commission or the invoice the payment paid. */
async function commissionForPayment(
  db: Executor,
  input: TakeBackInput,
): Promise<Commission | null> {
  const scope = and(
    eq(commissions.workspaceId, input.workspaceId),
    isNull(commissions.reassignedAt),
    eq(commissions.livemode, input.livemode),
  );
  if (input.providerPayment) {
    const [commission] = await db
      .select()
      .from(commissions)
      .where(
        and(
          scope,
          eq(commissions.provider, input.providerPayment.provider),
          eq(commissions.providerPaymentId, input.providerPayment.paymentId),
        ),
      )
      .for("update");
    return commission ?? null;
  }
  const paymentIntentId = input.object.paymentIntentId;
  if (!paymentIntentId) return null;
  const invoices = db
    .select({ id: invoicePayments.stripeInvoiceId })
    .from(invoicePayments)
    .where(
      and(
        eq(invoicePayments.workspaceId, input.workspaceId),
        eq(invoicePayments.livemode, input.livemode),
        eq(invoicePayments.stripePaymentIntentId, paymentIntentId),
      ),
    );
  const [oneOff] = await db
    .select()
    .from(commissions)
    .where(
      and(
        scope,
        isNull(commissions.stripeInvoiceId),
        eq(commissions.stripePaymentIntentId, paymentIntentId),
      ),
    )
    .for("update");
  if (oneOff) return oneOff;
  const [invoiced] = await db
    .select()
    .from(commissions)
    .where(and(scope, inArray(commissions.stripeInvoiceId, invoices)))
    .orderBy(asc(commissions.paidAt))
    .for("update");
  return invoiced ?? null;
}

/** Tells the company's webhooks the commission's net changed, and why. */
function announce(
  db: Executor,
  commission: Commission,
  change: CommissionChange,
) {
  return emitCommissionEvent(db, {
    type: "commission.updated",
    change,
    commission,
  });
}

const takenBackChange = {
  refund: "refunded",
  dispute: "disputed",
} as const satisfies Record<TakeBackInput["kind"], CommissionChange>;

/** Reverse the adjusted commission proportionally, capped at its net. */
export async function takeBack(
  db: Executor,
  input: TakeBackInput,
): Promise<TakeBackOutcome> {
  await lockWorkspaceMoney(db, input.workspaceId);
  const commission = await commissionForPayment(db, input);
  if (!commission) return "no_commission";
  const key = await keyOf(db, input, input.kind, commission);
  if (await findEntry(db, input.workspaceId, key)) return "already_done";

  if (!input.providerPayment) {
    const restored = await findEntry(
      db,
      input.workspaceId,
      await keyOf(db, input, reinstatedKind[input.kind], commission),
    );
    if (restored?.commissionId === commission.id) return "already_done";
  }
  const totals = await commissionTotals(db, commission.id);
  const share = reversalFor({
    commission: money(
      adjustedCommission({
        earned: commission.amount,
        adjustments: totals.adjustments,
      }),
      commission.currency,
    ),
    paid: commission.paidAmount,
    refundedBefore: totals.takenBack,
    reversedBefore: totals.reversed,
    refundedNow: input.object.amount,
  });
  const reversal = share.amount < totals.net ? share.amount : totals.net;
  // Recorded even when nothing is left to reverse, so the refunded total
  // stays right for any refund after it.
  const added = await addEntry(db, {
    workspaceId: input.workspaceId,
    livemode: commission.livemode,
    affiliateId: commission.affiliateId,
    commissionId: commission.id,
    kind: input.kind,
    amount: reversal > 0n ? -reversal : 0n,
    currency: commission.currency,
    stripeAmount: input.object.amount,
    stripeObjectId: input.object.id,
    idempotencyKey: key,
    providerEventId: input.providerEventId,
  });
  if (added) await announce(db, commission, takenBackChange[input.kind]);
  return "reversed";
}

/**
 * Undoes a reversal when the money came back: a refund failed or was
 * canceled, or the company won the dispute. A commission rejected, or
 * superseded by an earlier payment, stays at zero.
 */
export async function reinstate(
  db: Executor,
  input: TakeBackInput,
): Promise<TakeBackOutcome> {
  await lockWorkspaceMoney(db, input.workspaceId);
  const commission = await commissionForPayment(db, input);
  if (!commission) return "no_commission";
  const original = await findEntry(
    db,
    input.workspaceId,
    await keyOf(db, input, input.kind, commission),
  );
  if (
    commission.review === "rejected" ||
    (await findEntry(db, input.workspaceId, supersededKey(commission.id)))
  ) {
    return "nothing_to_reinstate";
  }
  const kind = reinstatedKind[input.kind];
  const key = await keyOf(db, input, kind, commission);
  if (!original || original.commissionId !== commission.id) {
    await rememberOutcome(db, input, commission, key);
    return "nothing_to_reinstate";
  }
  const prior = await findEntry(db, input.workspaceId, key);
  const totals = await commissionTotals(db, commission.id);
  // A withdrawal may have exhausted the commission before another refund.
  // Remove only this object's payment amount from the cumulative share.
  const returned = prior ? 0n : (original.stripeAmount ?? 0n);
  const restored =
    totals.reversed -
    reversedShare(commission, totals.adjustments, totals.takenBack - returned);
  // Older entries restored the original debit in full. Repair the difference
  // on replay, but never reinterpret a subsequent hand adjustment.
  if (
    prior &&
    (!restored ||
      prior.commissionId !== commission.id ||
      (await adjustedSince(db, commission.id, prior.id)))
  )
    return "already_done";
  const added = await addEntry(db, {
    workspaceId: input.workspaceId,
    livemode: commission.livemode,
    affiliateId: commission.affiliateId,
    commissionId: commission.id,
    kind: restored < 0n ? input.kind : kind,
    amount: restored,
    currency: original.currency,
    stripeAmount: prior ? null : -returned,
    stripeObjectId: input.object.id,
    idempotencyKey: prior ? `restore-correction:${prior.id}` : key,
    providerEventId: input.providerEventId,
  });
  if (!added) return "already_done";
  await announce(
    db,
    commission,
    restored < 0n ? takenBackChange[input.kind] : kind,
  );
  return "reinstated";
}

async function rememberOutcome(
  db: Executor,
  input: TakeBackInput,
  commission: Commission,
  key: string,
) {
  // A scan has no raw event for a delayed withdrawal to replay. Preserve
  // its terminal observation without moving money or announcing a change.
  if (!input.providerEventId && !input.providerPayment)
    await addEntry(db, {
      workspaceId: commission.workspaceId,
      livemode: commission.livemode,
      affiliateId: commission.affiliateId,
      commissionId: commission.id,
      kind: reinstatedKind[input.kind],
      amount: 0n,
      currency: commission.currency,
      stripeAmount: 0n,
      stripeObjectId: input.object.id,
      idempotencyKey: key,
      providerEventId: null,
    });
}
