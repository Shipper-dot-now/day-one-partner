import {
  type Database,
  type ProviderEvent,
  promotionCodeAssignments,
} from "@dop/db";
import type { Stripe } from "@dop/stripe";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { processingOwner } from "../stripe-events/owner.ts";
import { promotionCodeIds } from "./promotion-code.ts";

const Discount = z.union([
  z.string(),
  z.object({
    id: z.string().optional(),
    promotion_code: z.unknown().optional(),
  }),
]);
const Snapshot = z.object({
  id: z.string().optional(),
  discounts: z.array(Discount).nullish(),
  discount: Discount.nullish(),
});
const Event = z.object({ data: z.object({ object: Snapshot }) });

function unresolvedIds(object: z.infer<typeof Snapshot>) {
  const ids = new Set<string>();
  for (const value of [...(object.discounts ?? []), object.discount]) {
    if (typeof value === "string") ids.add(value);
    else if (value?.id && value.promotion_code === undefined) ids.add(value.id);
  }
  return ids;
}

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
  if (!supported || !event.providerAccountId) return [];
  const object = Event.parse(event.payload).data.object;
  const ids = unresolvedIds(object);
  if (!ids.size) return [];
  const connection = await processingOwner(input.db, event);
  if (connection?.status !== "active") return [];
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
  if (!object.id || !stripeFor)
    throw new Error("Stripe access is required to expand discounts");
  const stripe = await stripeFor(connection.connectionId);
  const expanded =
    event.type === "invoice.paid"
      ? await stripe.invoices.retrieve(object.id, { expand: ["discounts"] })
      : await stripe.subscriptions.retrieve(object.id, {
          expand: ["discounts"],
        });
  return expandedPromotions(ids, expanded.discounts, event.type);
}

function expandedPromotions(
  ids: Set<string>,
  discounts: Stripe.Invoice["discounts"],
  type: string,
) {
  const matching = [];
  for (const value of discounts) {
    if (typeof value === "string" || !ids.has(value.id)) continue;
    if (value.promotion_code === undefined)
      throw new Error("Stripe did not expand the original discount");
    matching.push(value);
    ids.delete(value.id);
  }
  // An old subscription can legitimately have lost its discount. A
  // paid invoice still needs a definite answer for each original ID.
  if (
    ids.size &&
    (type === "invoice.paid" ||
      discounts.some((value) => typeof value === "string" && ids.has(value)))
  )
    throw new Error("Stripe did not expand the original discount");
  return promotionCodeIds({ discounts: matching });
}
