import type { Database, PayoutAccount } from "@dop/db";
import type { Logger } from "@dop/logger";
import { accountCredentials } from "@dop/payouts";
import {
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
};

/**
 * The sender for a connected account, or null when its provider can't
 * send automatically yet (Wise: see docs/payouts.md).
 */
export function senderFor(
  deps: Pick<PayoutSendingDeps, "cipher" | "providerClients">,
  account: PayoutAccount,
): PayoutSender | null {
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

export const PROVIDER_NAMES = { paypal: "PayPal", wise: "Wise" } as const;
