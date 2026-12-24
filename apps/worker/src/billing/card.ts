import { billingCharges, isFreeWorkspace, workspaceBilling } from "@dop/db";
import {
  adoptSavedCard,
  refuseBlockedCountry,
  retryFeeInvoice,
} from "@dop/stripe";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { type FeeDeps, record } from "./fee-records.ts";

/**
 * After the owner saves a new card in the billing portal: makes it the one
 * fees are charged to, and tries every unpaid fee on it straight away, so
 * a workspace locked over a declined fee unlocks as soon as the new card
 * pays. Each fee is read from Stripe first, so a retry never pays twice.
 * A free workspace's old unpaid fees are never tried.
 */
export async function chargeSavedCard(
  deps: FeeDeps,
  input: { workspaceId: string; now: Date },
): Promise<{ paid: number }> {
  if (await isFreeWorkspace(deps.db, input.workspaceId)) return { paid: 0 };
  const [billing] = await deps.db
    .select()
    .from(workspaceBilling)
    .where(
      and(
        eq(workspaceBilling.workspaceId, input.workspaceId),
        eq(workspaceBilling.livemode, deps.livemode),
      ),
    );
  if (!billing?.stripeSubscriptionId) return { paid: 0 };
  // The portal lets the billing country change along with the card.
  if (
    await refuseBlockedCountry(deps.db, deps.billingStripe, {
      ...input,
      livemode: deps.livemode,
    })
  ) {
    return { paid: 0 };
  }
  const card = await adoptSavedCard(deps.billingStripe, {
    customerId: billing.stripeCustomerId,
    subscriptionId: billing.stripeSubscriptionId,
  });
  if (!card) return { paid: 0 };
  const unpaid = await deps.db
    .select()
    .from(billingCharges)
    .where(
      and(
        eq(billingCharges.workspaceId, input.workspaceId),
        eq(billingCharges.livemode, deps.livemode),
        eq(billingCharges.standalone, true),
        isNotNull(billingCharges.stripeInvoiceId),
        isNull(billingCharges.settledAt),
      ),
    );
  let paid = 0;
  for (const charge of unpaid) {
    if (!charge.stripeInvoiceId) continue;
    const invoice = await retryFeeInvoice(deps.billingStripe, {
      invoiceId: charge.stripeInvoiceId,
      card,
    });
    await record(deps, charge, { ...invoice, now: input.now });
    if (invoice.outcome === "paid") paid += 1;
  }
  return { paid };
}
