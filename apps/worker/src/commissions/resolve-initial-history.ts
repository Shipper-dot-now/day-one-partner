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
import { customerOfEvent } from "../stripe-events/references.ts";
import { workspaceUsesInitialRates } from "./affiliate-rule.ts";
import { fetchInitialPaymentHistory } from "./fetch-initial-history.ts";
import type { InitialPaymentHistory } from "./initial-history.ts";
import { initialRateTarget } from "./initial-program.ts";
import { stripeExclusions } from "./payment-order.ts";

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
  if (target.existing && (await excludedSale(db, event, sale)))
    return undefined;
  if (!stripeFor)
    throw new Error(
      "Stripe access is required to verify initial rate payment history",
    );
  const invoiceIds =
    !target.existing && customerId
      ? await pendingInvoiceIds(db, event, customerId, owner.workspaceId)
      : [];
  if (event.type === "invoice.paid")
    invoiceIds.push(EventJson.parse(event.payload).data.object.id);
  return fetchInitialPaymentHistory({
    scope: {
      db,
      workspaceId: owner.workspaceId,
      livemode: event.livemode,
      stripeAccountId: event.providerAccountId,
    },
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
  workspaceId: string,
) {
  if (!event.providerAccountId) return [];
  const earlier = await db
    .select({ payload: providerEvents.payload })
    .from(providerEvents)
    .where(
      and(
        eq(providerEvents.workspaceId, workspaceId),
        eq(providerEvents.providerAccountId, event.providerAccountId),
        eq(providerEvents.livemode, event.livemode),
        eq(providerEvents.type, "invoice.paid"),
        isNotNull(providerEvents.processedAt),
        eq(providerEvents.provider, "stripe"),
        sql`${customerOfEvent} = ${customerId}`,
      ),
    );
  const repaired = await db
    .select({ id: commissions.stripeInvoiceId })
    .from(commissions)
    .where(
      and(
        eq(commissions.workspaceId, workspaceId),
        eq(commissions.livemode, event.livemode),
        eq(commissions.stripeCustomerId, customerId),
        isNull(commissions.providerEventId),
        isNull(commissions.reassignedAt),
        isNotNull(commissions.stripeInvoiceId),
      ),
    );
  return [
    ...earlier.map(({ payload }) => EventJson.parse(payload).data.object.id),
    ...repaired.flatMap((row) => (row.id ? [row.id] : [])),
  ];
}

async function excludedSale(
  db: Database,
  event: ProviderEvent,
  sale: SaleInput,
) {
  const customerId = sale.stripeCustomerId;
  if (!customerId) return false;
  const key =
    event.type === "invoice.paid"
      ? `invoice:${EventJson.parse(event.payload).data.object.id}`
      : `payment:${sale.stripePaymentIntentId}`;
  const excluded = await stripeExclusions(db, sale, customerId, [key]);
  return excluded.has(key);
}
