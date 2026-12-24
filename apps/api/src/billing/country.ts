import { isBlockedCountry } from "@dop/core";
import { billingCheckouts, type Database } from "@dop/db";

/**
 * Whether this owner can't be billed: their IP or their billing address is
 * in the United Arab Emirates. Every ask is recorded with both countries,
 * before anything is created in Stripe.
 */
export async function refusesCheckout(
  db: Database,
  input: {
    workspaceId: string;
    livemode: boolean;
    ipCountry: string | null;
    billingCountry: string;
  },
): Promise<boolean> {
  const refused =
    isBlockedCountry(input.ipCountry) || isBlockedCountry(input.billingCountry);
  await db.insert(billingCheckouts).values({ ...input, refused });
  return refused;
}
