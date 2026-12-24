import {
  type Commission,
  type Executor,
  invoicePayments,
  ledgerEntries,
} from "@dop/db";
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import type { EventContext } from "../stripe-events/context.ts";
import { earnCommission } from "./earn.ts";
import { replayPayment } from "./stripe-take-back.ts";
import { reinstate, takeBack } from "./take-back.ts";

/** Daily repair may be the only evidence for a sale or a refund. Its
 * recorded base is already prorated, so use the paid total as denominator. */
export async function replayRepairs(
  context: EventContext,
  previous: Commission[],
) {
  for (const row of previous.sort(
    (a, b) => a.paidAt.getTime() - b.paidAt.getTime(),
  )) {
    if (!row.providerEventId) {
      await earnCommission(context.db, {
        workspaceId: row.workspaceId,
        livemode: row.livemode,
        hashIp: context.hashIp,
        providerEventId: null,
        initialPaymentHistory: context.initialPaymentHistory,
        payment: {
          invoiceId: row.stripeInvoiceId,
          paymentIntentId: row.stripePaymentIntentId,
          customerId: row.stripeCustomerId,
          customerEmail: null,
          currency: row.saleCurrency,
          paid: row.paidAmount,
          total: row.paidAmount,
          totalExcludingTax: row.baseAmount,
          paidAt: row.paidAt,
        },
      });
      // A link or withdrawal can already be stored but still queued.
      // Apply it before releasing the replacement award to its new owner.
      await replayPayment(
        context.db,
        {
          workspaceId: row.workspaceId,
          livemode: row.livemode,
          stripeAccountId: context.event.providerAccountId,
          includeUnassigned: true,
        },
        {
          invoiceId: row.stripeInvoiceId,
          paymentIntentId: row.stripePaymentIntentId,
        },
      );
    }
    await replayReversals(context.db, row);
  }
}

async function paymentOf(db: Executor, row: Commission) {
  if (!row.stripeInvoiceId) return row.stripePaymentIntentId;
  const [link] = await db
    .select()
    .from(invoicePayments)
    .where(
      and(
        eq(invoicePayments.workspaceId, row.workspaceId),
        eq(invoicePayments.livemode, row.livemode),
        eq(invoicePayments.stripeInvoiceId, row.stripeInvoiceId),
      ),
    )
    .limit(1);
  return link?.stripePaymentIntentId ?? null;
}

async function replayReversals(db: Executor, row: Commission) {
  const entries = await db
    .select()
    .from(ledgerEntries)
    .where(
      and(
        eq(ledgerEntries.commissionId, row.id),
        inArray(ledgerEntries.kind, [
          "refund",
          "refund_reversed",
          "dispute",
          "dispute_reinstated",
        ]),
        isNotNull(ledgerEntries.stripeObjectId),
      ),
    )
    .orderBy(asc(ledgerEntries.createdAt), asc(ledgerEntries.id));
  if (!entries.some((entry) => !entry.providerEventId)) return;
  const paymentIntentId = await paymentOf(db, row);
  if (!paymentIntentId)
    throw new Error("Missing payment link for a repaired reversal");
  for (const entry of entries) {
    if (!entry.stripeObjectId || entry.stripeAmount === null) continue;
    const move = entry.stripeAmount > 0n ? takeBack : reinstate;
    await move(db, {
      workspaceId: row.workspaceId,
      livemode: row.livemode,
      providerEventId: entry.providerEventId,
      kind: entry.kind.startsWith("refund") ? "refund" : "dispute",
      object: {
        paymentIntentId,
        id: entry.stripeObjectId,
        status: entry.kind,
        currency: row.saleCurrency,
        amount:
          entry.stripeAmount > 0n ? entry.stripeAmount : -entry.stripeAmount,
      },
    });
  }
}
