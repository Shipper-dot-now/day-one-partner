import {
  commissions,
  type Executor,
  type ImportedCustomer,
  invoicePayments,
} from "@dop/db";
import type { Stripe } from "@dop/stripe";
import { and, eq, inArray, or } from "drizzle-orm";
import {
  applyStripeTakeBack,
  stripeMovement,
  takeBackAction,
} from "../commissions/stripe-take-back.ts";

export async function customerAdjustment(
  tx: Executor,
  row: ImportedCustomer,
  source:
    | { kind: "refund" | "dispute"; raw: unknown }
    | { id: string; type: string; payload: unknown },
) {
  const move =
    "kind" in source
      ? stripeMovement(source.kind, source.raw)
      : takeBackAction(source);
  if (!move) return;
  const { kind, object, action } = move;
  if (!object.paymentIntentId || !row.referralId) return;
  const invoices = tx
    .select({ id: invoicePayments.stripeInvoiceId })
    .from(invoicePayments)
    .where(
      and(
        eq(invoicePayments.workspaceId, row.workspaceId),
        eq(invoicePayments.livemode, row.livemode),
        eq(invoicePayments.stripePaymentIntentId, object.paymentIntentId),
      ),
    );
  const [related] = await tx
    .select({ id: commissions.id })
    .from(commissions)
    .where(
      and(
        eq(commissions.workspaceId, row.workspaceId),
        eq(commissions.referralId, row.referralId),
        or(
          eq(commissions.stripePaymentIntentId, object.paymentIntentId),
          inArray(commissions.stripeInvoiceId, invoices),
        ),
      ),
    )
    .limit(1);
  if (!related) return;
  await applyStripeTakeBack(
    tx,
    {
      workspaceId: row.workspaceId,
      livemode: row.livemode,
      kind,
      object,
      providerEventId: "id" in source ? source.id : null,
    },
    { stripeAccountId: row.stripeAccountId, includeUnassigned: true },
    action,
  );
}
export async function scanCustomerAdjustments(
  stripe: Stripe,
  row: ImportedCustomer,
) {
  const params = {
    created: { gte: Math.floor(row.cutoverAt.getTime() / 1000) },
    limit: 50,
    ...(row.catchupCursor ? { starting_after: row.catchupCursor } : {}),
  };
  if (row.catchupPhase === "refunds") {
    const page = await stripe.refunds.list(params);
    return {
      data: page.data,
      kind: "refund" as const,
      phase: page.has_more ? ("refunds" as const) : ("disputes" as const),
      cursor: page.has_more ? (page.data.at(-1)?.id ?? null) : null,
    };
  }
  const page = await stripe.disputes.list(params);
  return {
    data: page.data,
    kind: "dispute" as const,
    phase: page.has_more ? ("disputes" as const) : ("events" as const),
    cursor: page.has_more ? (page.data.at(-1)?.id ?? null) : null,
  };
}
