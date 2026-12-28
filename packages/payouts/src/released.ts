/**
 * Whether this version can send payouts through PayPal at all. It was off
 * while it could pay someone twice or pay for a refunded sale; those are
 * fixed (docs/payouts.md, "Automatic payouts"). Each install still has to
 * set AUTOMATIC_PAYOUTS=on.
 */
export const AUTOMATIC_PAYOUTS_RELEASED = true as boolean;

/** Whether an install offers it, from its AUTOMATIC_PAYOUTS setting. */
export const automaticPayoutsOffered = (setting: "on" | "off"): boolean =>
  AUTOMATIC_PAYOUTS_RELEASED && setting === "on";
