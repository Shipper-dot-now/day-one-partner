import {
  commissions,
  type Database,
  type ProviderEvent,
  providerEvents,
  stripeConnections,
} from "@dop/db";
import type { Stripe } from "@dop/stripe";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { SaleInput } from "../attribution/attribute-sale.ts";
import { workspaceUsesInitialRates } from "./affiliate-rule.ts";
import { fetchInitialPaymentHistory } from "./fetch-initial-history.ts";
import type { InitialPaymentHistory } from "./initial-history.ts";
import { initialRateTarget } from "./initial-program.ts";

const EventJson = z.object({
  data: z.object({
    object: z.object({
      id: z.string(),
      customer: z.union([z.string(), z.object({ id: z.string() })]).nullish(),
      payment_intent: z
        .union([z.string(), z.object({ id: z.string() })])
        .nullish(),
    }),
  }),
});
const idOf = (value: string | { id: string } | null | undefined) =>
  typeof value === "string" ? value : (value?.id ?? null);

/**
 * A billing tool's payment (see billing-tool-payment.ts) earns for whoever
 * its customer is already credited to; it credits nobody itself.
 */
function billingToolSale(event: ProviderEvent, workspaceId: string): SaleInput {
  const { object } = EventJson.parse(event.payload).data;
  return {
    workspaceId,
    livemode: event.livemode,
    referral: null,
    stripeCustomerId: idOf(object.customer),
    stripePaymentIntentId: idOf(object.payment_intent),
    source: "checkout",
    providerEventId: event.id,
    at: event.receivedAt,
  };
}

/** Resolve source facts before any commission or attribution transaction. */
export async function resolveInitialPaymentHistory(input: {
  db: Database;
  event: ProviderEvent;
  stripeFor?: ((connectionId: string) => Promise<Stripe>) | undefined;
  /** What the event says about who referred its customer, if anything. */
  sale: SaleInput | null;
  /** A billing tool's payment, which earns itself (see billing-tool-payment). */
  billingToolPayment: boolean;
}): Promise<InitialPaymentHistory | undefined> {
  const { db, event, stripeFor } = input;
  if (!event.providerAccountId || !(input.sale || input.billingToolPayment))
    return undefined;
  const owner = await scheduledWorkspace(db, event);
  if (!owner) return undefined;
  const sale = input.sale ?? billingToolSale(event, owner.workspaceId);
  const { stripeCustomerId: customerId } = sale;
  if (!customerId && !sale.stripePaymentIntentId) return undefined;
  const target = await initialRateTarget(db, sale);
  if (!target) return undefined;
  if (!stripeFor)
    throw new Error(
      "Stripe access is required to verify initial rate payment history",
    );
  const invoiceIds =
    !target.existing && customerId
      ? await pendingInvoiceIds(db, event, customerId)
      : [];
  if (event.type === "invoice.paid")
    invoiceIds.push(EventJson.parse(event.payload).data.object.id);
  return fetchInitialPaymentHistory({
    stripe: await stripeFor(owner.connectionId),
    customerId,
    invoiceIds: [...new Set(invoiceIds)],
    livemode: event.livemode,
  });
}

async function scheduledWorkspace(db: Database, event: ProviderEvent) {
  if (!event.providerAccountId) return undefined;
  const [owner] = await db
    .select({
      connectionId: stripeConnections.id,
      workspaceId: stripeConnections.workspaceId,
    })
    .from(stripeConnections)
    .where(
      and(
        eq(stripeConnections.stripeAccountId, event.providerAccountId),
        eq(stripeConnections.livemode, event.livemode),
        eq(stripeConnections.status, "active"),
        workspaceUsesInitialRates(db, stripeConnections.workspaceId),
      ),
    )
    .limit(1);
  return owner;
}

async function pendingInvoiceIds(
  db: Database,
  event: ProviderEvent,
  customerId: string,
) {
  if (!event.providerAccountId) return [];
  const earlier = await db
    .select({ payload: providerEvents.payload })
    .from(providerEvents)
    .leftJoin(
      commissions,
      and(
        eq(commissions.workspaceId, providerEvents.workspaceId),
        eq(commissions.livemode, providerEvents.livemode),
        sql`${commissions.stripeInvoiceId} = ${providerEvents.payload} -> 'data' -> 'object' ->> 'id'`,
      ),
    )
    .where(
      and(
        eq(providerEvents.providerAccountId, event.providerAccountId),
        eq(providerEvents.livemode, event.livemode),
        eq(providerEvents.type, "invoice.paid"),
        isNotNull(providerEvents.processedAt),
        isNull(commissions.id),
        sql`${providerEvents.payload} -> 'data' -> 'object' ->> 'customer' = ${customerId}`,
      ),
    );
  return earlier.map(({ payload }) => EventJson.parse(payload).data.object.id);
}
