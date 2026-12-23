/**
 * Whether this version can send payouts through PayPal at all. Off: it can
 * pay someone twice, or pay for a refunded sale, so no setting turns it on.
 * Payout files and recording payouts by hand don't depend on it. To bring
 * it back, fix those (docs/payouts.md, "Automatic payouts"), then make this
 * true; each install still has to set AUTOMATIC_PAYOUTS=on.
 */
export const AUTOMATIC_PAYOUTS_RELEASED = false as boolean;

/** Whether an install offers it, from its AUTOMATIC_PAYOUTS setting. */
export const automaticPayoutsOffered = (setting: "on" | "off"): boolean =>
  AUTOMATIC_PAYOUTS_RELEASED && setting === "on";
