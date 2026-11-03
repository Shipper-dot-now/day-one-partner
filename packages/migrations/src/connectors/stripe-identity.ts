import type { MigrationConnector, MigrationSourceCustomerData } from "@dop/db";
import { MigrationConflict } from "../records.ts";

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
 * Which Stripe customer a source customer is: the ID the source gave, else
 * the only customer in the connected Stripe account with their email. The
 * caller verifies it against the account and mode either way. Anything less
 * certain stays in Customer review.
 */
export async function stripeIdentity(
  deps: { findStripeCustomerByEmail: CustomerEmailFinder },
  item: MigrationConnector,
  profile: Pick<MigrationSourceCustomerData, "stripeCustomerId" | "email">,
) {
  if (profile.stripeCustomerId)
    return { id: profile.stripeCustomerId, matchedBy: "id" as const };
  if (!profile.email)
    throw new MigrationConflict(
      "The source did not supply a Stripe customer ID or email. Confirm billing identity in Customer review.",
    );
  const found = await deps.findStripeCustomerByEmail(
    item.stripeConnectionId,
    profile.email,
  );
  if (found.status === "found")
    return { id: found.id, matchedBy: "email" as const };
  throw new MigrationConflict(
    found.status === "several"
      ? "The source did not supply a Stripe customer ID, and several Stripe customers have this email. Choose one in Customer review."
      : "The source did not supply a Stripe customer ID, and no Stripe customer has this email. Confirm billing identity in Customer review.",
  );
}
