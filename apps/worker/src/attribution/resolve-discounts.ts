import {
  type Database,
  type ProviderEvent,
  promotionCodeAssignments,
  stripeConnections,
} from "@dop/db";
import {
  type Stripe,
  StripeConnectionInactiveError,
  stripeErrorKind,
} from "@dop/stripe";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { promotionCodeIds } from "./promotion-code.ts";

const Snapshot = z.object({
  id: z.string().optional(),
  discounts: z
    .array(
      z.union([
        z.string(),
        z.object({ id: z.string().optional() }).passthrough(),
      ]),
    )
    .nullish(),
});
const Event = z.object({ data: z.object({ object: Snapshot }) });

/**
 * The connection ended, or Stripe refuses its credentials outright. A key
 * merely missing a permission still fails, so the event is retried once
 * the company grants it.
 */
const lostAccess = (error: unknown) =>
  error instanceof StripeConnectionInactiveError ||
  stripeErrorKind(error) === "authentication";

/** Resolve only discount IDs present in the original event, never current replacements. */
export async function resolveEventDiscounts(input: {
  db: Database;
  event: ProviderEvent;
  stripeFor?: ((connectionId: string) => Promise<Stripe>) | undefined;
}): Promise<string[]> {
  const { event, stripeFor } = input;
  const supported =
    event.type === "invoice.paid" ||
    event.type === "customer.subscription.created";
  if (!supported || !stripeFor || !event.providerAccountId) return [];
  const object = Event.parse(event.payload).data.object;
  const ids =
    object.discounts?.filter(
      (value): value is string => typeof value === "string",
    ) ?? [];
  if (ids.length === 0 || !object.id) return [];
  const [connection] = await input.db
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
      ),
    );
  if (!connection) return [];
  const [assignment] = await input.db
    .select({ id: promotionCodeAssignments.id })
    .from(promotionCodeAssignments)
    .where(
      and(
        eq(promotionCodeAssignments.workspaceId, connection.workspaceId),
        eq(promotionCodeAssignments.stripeAccountId, event.providerAccountId),
        eq(promotionCodeAssignments.livemode, event.livemode),
      ),
    )
    .limit(1);
  if (!assignment) return [];
  let expanded: { discounts: (string | { id: string })[] };
  try {
    const stripe = await stripeFor(connection.id);
    expanded =
      event.type === "invoice.paid"
        ? await stripe.invoices.retrieve(object.id, { expand: ["discounts"] })
        : await stripe.subscriptions.retrieve(object.id, {
            expand: ["discounts"],
          });
  } catch (error) {
    // Without working credentials the codes can't be looked up; the event
    // still goes through instead of failing until it's dropped.
    if (lostAccess(error)) return [];
    throw error;
  }
  const matching = expanded.discounts.filter(
    (value) => typeof value !== "string" && ids.includes(value.id),
  );
  return promotionCodeIds({ discounts: matching });
}
