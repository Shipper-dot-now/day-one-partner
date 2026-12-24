import { type Executor, providerEvents, stripeConnections } from "@dop/db";
import { and, asc, eq, isNull, like, or, sql } from "drizzle-orm";

// Stripe expandable references can be either an id or an object containing it.
const object = sql`${providerEvents.payload} -> 'data' -> 'object'`;
export const customerOfEvent = sql`coalesce(${object}->'customer'->>'id', ${object}->>'customer')`;
export const intentOfEvent = sql`coalesce(${object}->'payment_intent'->>'id', ${object}->>'payment_intent')`;

type PaymentScope = {
  workspaceId: string;
  livemode: boolean;
  stripeAccountId: string | null;
  includeUnassigned?: boolean;
};

/** Match the same connection at receipt as eventOwner. Queued Stripe
 * events have no workspace yet and cannot follow an account transfer. */
export function stripeEventScope(scope: PaymentScope) {
  const ownsPending = and(
    isNull(providerEvents.workspaceId),
    isNull(providerEvents.processedAt),
    sql`(select ${stripeConnections.workspaceId} from ${stripeConnections}
      where ${stripeConnections.stripeAccountId} = ${providerEvents.providerAccountId}
        and ${stripeConnections.livemode} = ${providerEvents.livemode}
      order by (${stripeConnections.connectedAt} <= ${providerEvents.receivedAt}) desc,
        ${stripeConnections.connectedAt} desc limit 1) = ${scope.workspaceId}`,
  );
  return and(
    eq(providerEvents.provider, "stripe"),
    eq(providerEvents.providerAccountId, scope.stripeAccountId ?? ""),
    eq(providerEvents.livemode, scope.livemode),
    or(
      eq(providerEvents.workspaceId, scope.workspaceId),
      scope.includeUnassigned ? ownsPending : undefined,
    ),
  );
}

export function pendingInvoiceLinks(
  db: Executor,
  scope: PaymentScope,
  invoiceId: string,
) {
  return db
    .select({ payload: providerEvents.payload })
    .from(providerEvents)
    .where(
      and(
        stripeEventScope(scope),
        isNull(providerEvents.processedAt),
        eq(providerEvents.type, "invoice_payment.paid"),
        sql`coalesce(${object}->'invoice'->>'id', ${object}->>'invoice') = ${invoiceId}`,
      ),
    );
}

export function storedTakeBacks(
  db: Executor,
  scope: PaymentScope,
  paymentIntentId: string,
) {
  return db
    .select({
      id: providerEvents.id,
      type: providerEvents.type,
      payload: providerEvents.payload,
    })
    .from(providerEvents)
    .where(
      and(
        stripeEventScope(scope),
        or(
          like(providerEvents.type, "refund.%"),
          like(providerEvents.type, "charge.dispute.%"),
        ),
        sql`${intentOfEvent} = ${paymentIntentId}`,
      ),
    )
    .orderBy(asc(providerEvents.receivedAt));
}
