import type { MigrationSourceCustomerData } from "@dop/db";

/**
 * Source states that mean someone signed up through a referral but hasn't
 * paid: FirstPromoter's "signup", Rewardful's and Tolt's "lead".
 */
const BEFORE_FIRST_PAYMENT = new Set(["signup", "lead"]);

/**
 * Whether the source says this customer never paid. Only when it's plain:
 * no date they became a customer, and a pre-payment state. Anything else,
 * including no state at all, is treated as possibly paying.
 */
export function awaitingFirstPayment(
  profile: Pick<MigrationSourceCustomerData, "customerSince" | "state">,
) {
  return (
    !profile.customerSince &&
    BEFORE_FIRST_PAYMENT.has(profile.state?.toLowerCase() ?? "")
  );
}
