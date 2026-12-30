import type { ManagedPayoutsFactory } from "@dop/providers";

/**
 * Managed payouts are a hosted service of Day One Partner's, built in a
 * separate private package that replaces this one when the hosted version
 * is deployed (docs/payouts.md, "Managed payouts"). This one offers
 * nothing, so self-hosted installs show managed payouts as unavailable.
 * The real package keeps this name, export and dependency list, so the
 * lockfile stays the same.
 */
export const createManagedPayouts: ManagedPayoutsFactory = () => null;

/** Whether this build carries the real service. */
export const MANAGED_PAYOUTS_BUILT = false as boolean;
