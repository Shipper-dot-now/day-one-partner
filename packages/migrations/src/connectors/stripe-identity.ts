import type { ImportedCustomer, MigrationConnector } from "@dop/db";
import { MigrationConflict } from "../records.ts";
import { inferredStripeId } from "../source-customers.ts";

/** Only a genuine absence can be resolved by a future signup payment. */
export class NoBillingMatch extends MigrationConflict {}

/** The Stripe customers with an email: the only one, or how many there are. */
export type CustomerByEmail =
  | { status: "found"; id: string }
  | { status: "none" }
  | { status: "several" };
export type CustomerEmailFinder = (
  connectionId: string,
  email: string,
) => Promise<CustomerByEmail>;

/**
 * Which Stripe customer a source customer is, in order of certainty: the ID
 * the source gave; else the only Stripe customer a billing tool labelled
 * with the source's ID for them (Chargebee's handle, matched at the
 * switch); else the only customer in the connected Stripe account with
 * their email. The caller verifies it against the account and mode either
 * way. Anything less certain stays in Customer review.
 */
export async function stripeIdentity(
  deps: { findStripeCustomerByEmail: CustomerEmailFinder },
  item: MigrationConnector,
  customer: Pick<ImportedCustomer, "profile" | "billingReferenceMatches">,
) {
  const { profile, billingReferenceMatches: labelled } = customer;
  // A resumed import can still carry an ID inferred by the old reader.
  if (profile.stripeCustomerId && !inferredStripeId(item.source, profile))
    return { id: profile.stripeCustomerId, matchedBy: "id" as const };
  const [only] = labelled;
  if (only && labelled.length === 1)
    return { id: only, matchedBy: "billing_reference" as const };
  if (labelled.length > 1)
    throw new MigrationConflict(
      "Several Stripe customers carry this customer's billing ID from the source. Choose one in Customer review.",
    );
  if (!profile.email)
    throw new NoBillingMatch(
      "The source did not supply a Stripe customer ID or email. Confirm billing identity in Customer review.",
    );
  const found = await deps.findStripeCustomerByEmail(
    item.stripeConnectionId,
    profile.email,
  );
  if (found.status === "found")
    return { id: found.id, matchedBy: "email" as const };
  if (found.status === "several")
    throw new MigrationConflict(
      "The source did not supply a Stripe customer ID, and several Stripe customers have this email. Choose one in Customer review.",
    );
  throw new NoBillingMatch(
    "The source did not supply a Stripe customer ID, and no Stripe customer has this email. Confirm billing identity in Customer review.",
  );
}
