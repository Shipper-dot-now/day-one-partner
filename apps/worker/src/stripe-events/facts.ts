import {
  type Database,
  type ProviderEvent,
  providerEvents,
  stripeConnections,
} from "@dop/db";
import type { Stripe } from "@dop/stripe";
import { and, eq } from "drizzle-orm";
import {
  creditedBySignup,
  stripeFirstPayment,
} from "../attribution/first-payment.ts";
import { resolveEventDiscounts } from "../attribution/resolve-discounts.ts";
import type { FirstPayment } from "../attribution/signup-credit.ts";
import { stripeSale } from "../attribution/stripe-sale.ts";
import type { InitialPaymentHistory } from "../commissions/initial-history.ts";
import { resolveInitialPaymentHistory } from "../commissions/resolve-initial-history.ts";
import {
  type ProviderPayments,
  resolveProviderHistory,
} from "../provider-events/payment-history.ts";
import {
  classifyPastCharges,
  resolveBillingToolPayment,
} from "./billing-tool-payment.ts";
import { type PaddleEmail, resolvePaddleEmail } from "./paddle-email.ts";

type StripeFor = ((connectionId: string) => Promise<Stripe>) | undefined;

export type FactDeps = {
  stripeFor?: StripeFor;
  paddleEmail?: PaddleEmail | undefined;
  providerPayments?: ProviderPayments | undefined;
};

export type EventFacts = {
  resolvedPromotionCodeIds: string[];
  billingToolPayment: boolean | "unreferred";
  pastCharges?: ReadonlyMap<string, boolean> | undefined;
  initialPaymentHistory: InitialPaymentHistory | undefined;
  firstPayment: FirstPayment | undefined;
  customerEmail: string | null | undefined;
};

const NO_FACTS: EventFacts = {
  resolvedPromotionCodeIds: [],
  billingToolPayment: false,
  initialPaymentHistory: undefined,
  firstPayment: undefined,
  customerEmail: undefined,
};

/**
 * What an unprocessed event's handlers need from its provider's API, asked
 * before the event's transaction so no API call holds it open.
 */
export async function resolveEventFacts(
  db: Database,
  eventId: string,
  deps: FactDeps,
): Promise<EventFacts> {
  const [event] = await db
    .select()
    .from(providerEvents)
    .where(eq(providerEvents.id, eventId));
  if (!event || event.processedAt) return NO_FACTS;
  return factsForEvent(db, event, deps);
}

export async function factsForEvent(
  db: Database,
  event: ProviderEvent,
  deps: FactDeps,
): Promise<EventFacts> {
  if (event.provider === "stripe")
    return stripeFacts(db, event, deps.stripeFor);
  const customerEmail =
    event.provider === "paddle"
      ? await resolvePaddleEmail(db, event, deps.paddleEmail)
      : undefined;
  return {
    ...NO_FACTS,
    customerEmail,
    ...(await resolveProviderHistory({
      db,
      event,
      customerEmail: customerEmail ?? null,
      providerPayments: deps.providerPayments,
    })),
  };
}

async function stripeFacts(
  db: Database,
  event: ProviderEvent,
  stripeFor: StripeFor,
): Promise<EventFacts> {
  const asked = { db, event, stripeFor };
  const resolvedPromotionCodeIds = await resolveEventDiscounts(asked);
  const billingToolPayment = await resolveBillingToolPayment(asked);
  const connection = await activeConnection(db, event);
  const read = connection
    ? stripeSale({
        event,
        workspaceId: connection.workspaceId,
        resolvedPromotionCodeIds,
      })
    : null;
  const firstPayment = await firstPaymentOf();
  const sale = read && { ...read, firstPayment };
  const pastCharges =
    connection && sale
      ? await classifyPastCharges({
          ...asked,
          sale,
          connectionId: connection.id,
        })
      : undefined;
  const initialPaymentHistory = await resolveInitialPaymentHistory({
    ...asked,
    sale: sale && { ...sale, pastCharges },
    billingToolPayment: billingToolPayment === true,
  });
  return {
    resolvedPromotionCodeIds,
    pastCharges,
    billingToolPayment,
    initialPaymentHistory,
    firstPayment,
    customerEmail: undefined,
  };

  async function firstPaymentOf(): Promise<FirstPayment | undefined> {
    if (!stripeFor) return undefined;
    if (!connection || !read || !(await creditedBySignup(db, read)))
      return "not_asked";
    return stripeFirstPayment(await stripeFor(connection.id), read, {
      db,
      workspaceId: connection.workspaceId,
      livemode: event.livemode,
      stripeAccountId: event.providerAccountId ?? undefined,
    });
  }
}

async function activeConnection(db: Database, event: ProviderEvent) {
  if (!event.providerAccountId) return null;
  const [connection] = await db
    .select({
      id: stripeConnections.id,
      workspaceId: stripeConnections.workspaceId,
    })
    .from(stripeConnections)
    .where(
      and(
        eq(stripeConnections.stripeAccountId, event.providerAccountId),
        eq(stripeConnections.livemode, event.livemode),
        eq(stripeConnections.status, "active"),
        event.workspaceId
          ? eq(stripeConnections.workspaceId, event.workspaceId)
          : undefined,
      ),
    )
    .limit(1);
  return connection ?? null;
}
