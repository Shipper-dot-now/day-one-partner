import {
  commissions,
  type Database,
  type ProviderEvent,
  programs,
  providerEvents,
  stripeConnections,
} from "@dop/db";
import type { Stripe } from "@dop/stripe";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { promotionCodeIds } from "../attribution/promotion-code.ts";
import { fetchInitialPaymentHistory } from "./fetch-initial-history.ts";
import type { InitialPaymentHistory } from "./initial-history.ts";
import { initialRateTarget } from "./initial-program.ts";

const ObjectJson = z.object({
  id: z.string(),
  customer: z.union([z.string(), z.object({ id: z.string() })]).nullish(),
  payment_intent: z.union([z.string(), z.object({ id: z.string() })]).nullish(),
  client_reference_id: z.string().nullish(),
  metadata: z.record(z.string(), z.string()).nullish(),
  discounts: z.array(z.json()).nullish(),
  discount: z.json().nullish(),
});
const EventJson = z.object({
  created: z.number().int().optional(),
  data: z.object({ object: ObjectJson }),
});
const relevant = new Set([
  "invoice.paid",
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "customer.created",
  "customer.updated",
  "customer.subscription.created",
]);
const idOf = (value: string | { id: string } | null | undefined) =>
  typeof value === "string" ? value : (value?.id ?? null);

/** Resolve source facts before any commission or attribution transaction. */
export async function resolveInitialPaymentHistory(input: {
  db: Database;
  event: ProviderEvent;
  stripeFor?: ((connectionId: string) => Promise<Stripe>) | undefined;
  resolvedPromotionCodeIds: string[];
  /** A billing tool's payment, which earns itself (see billing-tool-payment). */
  billingToolPayment?: boolean;
}): Promise<InitialPaymentHistory | undefined> {
  const { db, event, stripeFor } = input;
  if (
    !event.providerAccountId ||
    !(relevant.has(event.type) || input.billingToolPayment)
  )
    return undefined;
  const owner = await scheduledWorkspace(db, event);
  if (!owner) return undefined;
  const parsed = EventJson.parse(event.payload);
  const object = parsed.data.object;
  const customerId =
    event.type.startsWith("customer.") &&
    !event.type.startsWith("customer.subscription.")
      ? object.id
      : idOf(object.customer);
  const paymentIntentId = idOf(object.payment_intent);
  if (!customerId && !paymentIntentId) return undefined;
  const target = await initialRateTarget({
    db,
    workspaceId: owner.workspaceId,
    customerId,
    paymentIntentId,
    referral:
      object.client_reference_id ?? object.metadata?.dop_referral ?? null,
    promotion: {
      stripeAccountId: event.providerAccountId,
      livemode: event.livemode,
      promotionCodeIds: [
        ...promotionCodeIds(object),
        ...input.resolvedPromotionCodeIds,
      ],
      eventCreatedAt:
        parsed.created === undefined
          ? event.receivedAt
          : new Date(parsed.created * 1000),
    },
  });
  if (!target) return undefined;
  if (!stripeFor)
    throw new Error(
      "Stripe access is required to verify initial rate payment history",
    );
  const invoiceIds =
    !target.existing && customerId
      ? await pendingInvoiceIds(db, event, customerId)
      : [];
  if (event.type === "invoice.paid") invoiceIds.push(object.id);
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
    .innerJoin(
      programs,
      eq(programs.workspaceId, stripeConnections.workspaceId),
    )
    .where(
      and(
        eq(stripeConnections.stripeAccountId, event.providerAccountId),
        eq(stripeConnections.livemode, event.livemode),
        eq(stripeConnections.status, "active"),
        isNotNull(programs.commissionInitialBasisPoints),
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
