import Stripe from "stripe";

/**
 * Pinned rather than following the SDK, so upgrading the package never
 * silently changes the shape of objects or webhook payloads we store.
 */
export const STRIPE_API_VERSION = "2026-09-30.endive";

const options = {
  apiVersion: STRIPE_API_VERSION,
  maxNetworkRetries: 2,
  appInfo: { name: "Day One Partner" },
} as const;

export function createStripeClient(secretKey: string): Stripe {
  return new Stripe(secretKey, options);
}

/**
 * A client for background jobs: when Stripe says an account is being
 * asked too much, it waits and asks again, which the SDK doesn't do. A
 * person waiting on a page gets the error instead.
 */
export const createPatientStripeClient = (secretKey: string): Stripe =>
  new Stripe(secretKey, {
    ...options,
    httpClient: Stripe.createFetchHttpClient(waitOutRateLimit(fetch)),
  });

/** Waits before each new try, in ms: 15 seconds in all. */
const RATE_LIMIT_WAITS = [1000, 2000, 4000, 8000];

/** Stripe refuses a rate-limited request unprocessed, so any can repeat. */
export function waitOutRateLimit(
  send: typeof fetch,
  waits: readonly number[] = RATE_LIMIT_WAITS,
): typeof fetch {
  return async (input, init) => {
    for (const wait of waits) {
      const response = await send(input, init);
      if (response.status !== 429) return response;
      await response.body?.cancel();
      // Spread out, so calls refused together don't return together.
      const spread = wait * (1 + Math.random() / 2);
      await new Promise((resolve) => setTimeout(resolve, spread));
    }
    return send(input, init);
  };
}

/**
 * A client for the install's own Stripe account. Without a key (a
 * self-hosted install) nothing calls it, as billing is off there; if
 * something did, Stripe would refuse the request.
 */
export const createOwnStripeClient = (secretKey: string | undefined): Stripe =>
  createStripeClient(secretKey ?? "sk_test_not_configured");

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
