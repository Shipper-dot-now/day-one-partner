import type { MigrationSourceCustomerData } from "@dop/db";

/** Source states that mean a paying customer cancelled. */
const CANCELLED = new Set(["cancelled", "canceled"]);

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

/**
 * Whether the source says this customer paid but has since cancelled: a
 * cancellation date, or a cancelled state, and not one who never paid.
 */
export function noLongerPaying(
  profile: Pick<
    MigrationSourceCustomerData,
    "customerSince" | "state" | "cancelledAt"
  >,
) {
  if (awaitingFirstPayment(profile)) return false;
  return (
    profile.cancelledAt !== null ||
    CANCELLED.has(profile.state?.toLowerCase() ?? "")
  );
}
