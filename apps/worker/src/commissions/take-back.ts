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
} from "@dop/db";
import { emitCommissionEvent } from "@dop/queue";
import type { MoneyTakenBack } from "@dop/stripe";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { addEntry, commissionTotals, findEntry } from "./ledger.ts";

export type TakeBackInput = {
  workspaceId: string;
  livemode: boolean;
  /** A refund, or the money a dispute withdrew. */
  kind: "refund" | "dispute";
  object: MoneyTakenBack;
  providerEventId: string | null;
};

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

/**
 * The commission earned on a payment, locked for the change: a one-off
 * payment's own commission, or the commission on the invoice it paid.
 */
async function commissionForPayment(
  db: Executor,
  input: TakeBackInput,
): Promise<Commission | null> {
  const paymentIntentId = input.object.paymentIntentId;
  if (!paymentIntentId) return null;
  const scope = and(
    eq(commissions.workspaceId, input.workspaceId),
    eq(commissions.livemode, input.livemode),
  );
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

/**
 * Takes back the share of a commission a refund or dispute removed. The
 * share follows what the customer got back, so partial refunds reverse
 * partly and a full refund reverses everything, the company's hand
 * adjustments included; never more than is left.
 */
export async function takeBack(
  db: Executor,
  input: TakeBackInput,
): Promise<TakeBackOutcome> {
  await lockWorkspaceMoney(db, input.workspaceId);
  const commission = await commissionForPayment(db, input);
  if (!commission) return "no_commission";
  const key = `${input.kind}:${input.object.id}`;
  if (await findEntry(db, input.workspaceId, key)) return "already_done";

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
 * canceled, or the company won the dispute. A rejected commission stays
 * at zero.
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
    `${input.kind}:${input.object.id}`,
  );
  if (!original || commission.review === "rejected") {
    return "nothing_to_reinstate";
  }
  const added = await addEntry(db, {
    workspaceId: input.workspaceId,
    livemode: commission.livemode,
    affiliateId: commission.affiliateId,
    commissionId: commission.id,
    kind: reinstatedKind[input.kind],
    amount: -original.amount,
    currency: original.currency,
    stripeAmount:
      original.stripeAmount === null ? null : -original.stripeAmount,
    stripeObjectId: input.object.id,
    idempotencyKey: `${reinstatedKind[input.kind]}:${input.object.id}`,
    providerEventId: input.providerEventId,
  });
  if (!added) return "already_done";
  await announce(db, commission, reinstatedKind[input.kind]);
  return "reinstated";
}
