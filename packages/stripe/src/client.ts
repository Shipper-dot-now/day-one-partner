import Stripe from "stripe";

/**
 * Pinned rather than following the SDK, so upgrading the package never
 * silently changes the shape of objects or webhook payloads we store.
 */
export const STRIPE_API_VERSION = "2026-09-30.endive";

export function createStripeClient(secretKey: string): Stripe {
  return new Stripe(secretKey, {
    apiVersion: STRIPE_API_VERSION,
    maxNetworkRetries: 2,
    appInfo: { name: "Day One Partner" },
  });
}

/** Live keys start sk_live_ / rk_live_; everything else is test or sandbox. */
export const isLiveKey = (secretKey: string) =>
  /^(sk|rk)_live_/.test(secretKey);

/** How a failed Stripe call failed, for callers that react differently. */
export function stripeErrorKind(
  error: unknown,
): "authentication" | "permission" | "resource_missing" | "other" {
  if (error instanceof Stripe.errors.StripeAuthenticationError) {
    return "authentication";
  }
  if (error instanceof Stripe.errors.StripePermissionError) return "permission";
  if (
    error instanceof Stripe.errors.StripeInvalidRequestError &&
    error.code === "resource_missing"
  ) {
    return "resource_missing";
  }
  return "other";
}

export type { Stripe };
