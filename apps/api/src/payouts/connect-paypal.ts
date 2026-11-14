import type { PayoutAccount } from "@dop/db";
import { savePayoutAccount } from "@dop/payouts";
import { ProviderAuthError } from "@dop/providers";
import type { AppDeps } from "../context.ts";

export type PayPalConnectResult =
  | { ok: true; account: PayoutAccount }
  | { ok: false; reason: "credentials_refused" | "payouts_not_enabled" };

/**
 * Connects the workspace's own PayPal REST app to send payouts from:
 * checks PayPal accepts the credentials and (when PayPal says which) that
 * the app may send Payouts, then stores them encrypted. Live credentials
 * in production, sandbox ones everywhere else.
 */
export async function connectPayPal(
  deps: Pick<AppDeps, "db" | "cipher" | "providers" | "stripe">,
  input: {
    workspaceId: string;
    userId: string;
    clientId: string;
    clientSecret: string;
  },
): Promise<PayPalConnectResult> {
  const credentials = {
    clientId: input.clientId.trim(),
    clientSecret: input.clientSecret.trim(),
  };
  const livemode = deps.stripe.livemode;
  const app = await deps.providers.clients
    .paypal(credentials, livemode)
    .app()
    .catch((error: unknown) => {
      if (error instanceof ProviderAuthError) return null;
      throw error;
    });
  // Sandbox and live apps have separate credentials: the other mode's are
  // refused here too.
  if (!app) return { ok: false, reason: "credentials_refused" };
  if (app.canSendPayouts === false)
    return { ok: false, reason: "payouts_not_enabled" };
  const account = await savePayoutAccount(deps.db, {
    workspaceId: input.workspaceId,
    provider: "paypal",
    livemode,
    cipher: deps.cipher,
    userId: input.userId,
    accountId: app.appId ?? credentials.clientId,
    accountName: null,
    credentials,
    at: new Date(),
  });
  return { ok: true, account };
}
