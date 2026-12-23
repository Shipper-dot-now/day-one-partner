import { earnPastPayments } from "../commissions/handlers.ts";
import type { EventContext } from "../stripe-events/context.ts";
import { attributeSale } from "./attribute-sale.ts";
import { stripeSale } from "./stripe-sale.ts";

/**
 * Credits the customer behind a Stripe event to the affiliate it names (see
 * stripe-sale.ts) and, when that creates a new referral, earns on any of
 * the customer's payments that arrived before it.
 */
export async function attributeStripeSale(
  context: EventContext,
): Promise<void> {
  const { workspaceId, event } = context;
  if (!workspaceId) return;
  const sale = stripeSale({
    event,
    workspaceId,
    resolvedPromotionCodeIds: context.resolvedPromotionCodeIds ?? [],
  });
  if (!sale) return;
  const outcome = await attributeSale(context.db, {
    ...sale,
    firstPayment: context.firstPayment,
  });
  if (outcome === "attributed" && sale.stripeCustomerId) {
    await earnPastPayments(context, sale.stripeCustomerId);
  }
}
