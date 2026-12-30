import type { Database, PayoutAccount } from "@dop/db";
import type { Logger } from "@dop/logger";
import { accountCredentials } from "@dop/payouts";
import {
  type ManagedPayouts,
  type PayoutSender,
  type PayPalCredentials,
  type ProviderClients,
  paypalSender,
} from "@dop/providers";
import type { JobQueue } from "@dop/queue";
import type { TokenCipher } from "@dop/stripe";

export type PayoutSendingDeps = {
  db: Database;
  boss: JobQueue;
  logger: Logger;
  cipher: TokenCipher;
  providerClients: ProviderClients;
  /** For the "you've been paid" emails' links. */
  webUrl: string;
  livemode: boolean;
  /** Whether payouts may be sent through PayPal (see @dop/payouts). */
  automaticPayouts: boolean;
  /** Managed payouts, where the build and install offer them. */
  managedPayouts: ManagedPayouts | null;
};

/**
 * The sender for a connected account, or null when its provider can't
 * send automatically yet (Wise: see docs/payouts.md).
 */
export function senderFor(
  deps: Pick<
    PayoutSendingDeps,
    "cipher" | "providerClients" | "managedPayouts"
  >,
  account: PayoutAccount,
): PayoutSender | null {
  if (account.provider === "managed")
    return account.status === "active"
      ? (deps.managedPayouts?.sender(account) ?? null)
      : null;
  if (account.provider !== "paypal") return null;
  const credentials = accountCredentials<PayPalCredentials>(
    deps.cipher,
    account,
  );
  if (!credentials) return null;
  return paypalSender(
    deps.providerClients.paypal(credentials, account.livemode),
  );
}

export const PROVIDER_NAMES = {
  paypal: "PayPal",
  wise: "Wise",
  managed: "Day 1 Partner payouts",
} as const;

/** Whether this worker may send through `provider` at all. */
export const canSend = (
  deps: Pick<PayoutSendingDeps, "managedPayouts" | "automaticPayouts">,
  provider: keyof typeof PROVIDER_NAMES,
): boolean =>
  provider === "managed" ? deps.managedPayouts !== null : deps.automaticPayouts;
