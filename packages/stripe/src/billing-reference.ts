/**
 * Billing tools that charge through Stripe label the Stripe customers they
 * create with their own customer ID. Chargebee writes "Chargebee handle:
 * <id>" into the customer's description, and affiliate platforms connected
 * to Chargebee (FirstPromoter, say) record that same ID for the customer.
 */
const LABELS = [/^chargebee handle:\s*(\S+)\s*$/i];

/** The billing tool's customer ID in a Stripe customer's description. */
export function billingReferenceOf(
  description: string | null | undefined,
): string | null {
  if (!description) return null;
  for (const label of LABELS) {
    const id = label.exec(description.trim())?.[1];
    if (id) return id;
  }
  return null;
}
