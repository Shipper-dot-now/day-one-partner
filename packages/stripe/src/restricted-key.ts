import Stripe from "stripe";
import { createStripeClient } from "./client.ts";
import { KEY_PERMISSIONS } from "./key-permissions.ts";

export type KeyCheck =
  | { ok: true; stripeAccountId: string; livemode: boolean }
  | { ok: false; reason: "not_restricted" | "wrong_mode" | "invalid" }
  | { ok: false; reason: "missing_permissions"; missing: string[] };

const RESTRICTED_KEY = /^rk_(test|live)_[A-Za-z0-9]+$/;

/** Runs every permission's probe, keeping each one's failure. */
function probeAll(stripe: Stripe) {
  return Promise.all(
    KEY_PERMISSIONS.map(async (permission) => {
      try {
        await permission.probe(stripe);
        return { permission, error: null };
      } catch (error) {
        return { permission, error };
      }
    }),
  );
}

/**
 * Checks a pasted key before we store it: a restricted key (never a full
 * secret key), in this environment's mode, that Stripe accepts and that can
 * read everything we need. Returns the Stripe account it belongs to.
 */
export async function checkRestrictedKey(input: {
  apiKey: string;
  livemode: boolean;
  /** Tests swap in a fake Stripe; production uses the real one. */
  client?: (apiKey: string) => Stripe;
}): Promise<KeyCheck> {
  const apiKey = input.apiKey.trim();
  const mode = RESTRICTED_KEY.exec(apiKey)?.[1];
  if (!mode) return { ok: false, reason: "not_restricted" };
  if ((mode === "live") !== input.livemode) {
    return { ok: false, reason: "wrong_mode" };
  }

  const stripe = (input.client ?? createStripeClient)(apiKey);
  const failures = (await probeAll(stripe)).filter((p) => p.error !== null);
  if (
    failures.some(
      (p) => p.error instanceof Stripe.errors.StripeAuthenticationError,
    )
  ) {
    return { ok: false, reason: "invalid" };
  }
  const missing = failures
    .filter((p) => p.error instanceof Stripe.errors.StripePermissionError)
    .map((p) => p.permission.label);
  if (missing.length > 0) {
    return { ok: false, reason: "missing_permissions", missing };
  }
  // Anything else (Stripe unavailable, network) isn't the key's fault.
  if (failures[0]) throw failures[0].error;

  const account = await stripe.accounts.retrieveCurrent();
  return { ok: true, stripeAccountId: account.id, livemode: mode === "live" };
}
