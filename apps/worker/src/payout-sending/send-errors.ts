import type { PayoutAccount } from "@dop/db";
import { payouts } from "@dop/db";
import {
  type PayoutProvider,
  releaseUnsent,
  revokePayoutAccount,
} from "@dop/payouts";
import {
  ProviderAuthError,
  ProviderRefusedError,
  ProviderRequestError,
} from "@dop/providers";
import { and, eq, isNull } from "drizzle-orm";
import { type PayoutSendingDeps, PROVIDER_NAMES } from "./sender.ts";

type SendInput = { batchId: string; provider: PayoutProvider };

/**
 * PayPal's refusals that mean it made no batch, in words for the company.
 * Only these hand the payouts back to be paid by hand: after any other
 * error PayPal may have made the batch, so the send is retried (under the
 * same key, which PayPal answers with the original batch).
 */
const REFUSALS: Record<string, string> = {
  INSUFFICIENT_FUNDS:
    "Your PayPal balance doesn't cover this batch and PayPal's fees. Add funds, then send again.",
  AUTHORIZATION_ERROR:
    "PayPal hasn't enabled Payouts on your account yet. Request it in PayPal, then send again.",
  SENDER_ACCOUNT_UNVERIFIED:
    "Your PayPal account isn't verified yet. Verify it in PayPal, then send again.",
  ACCOUNT_RESTRICTED: "PayPal has restricted your account.",
  ACCOUNT_UNCONFIRMED_EMAIL:
    "Your PayPal account's email isn't confirmed yet. Confirm it in PayPal, then send again.",
  VALIDATION_ERROR:
    "PayPal refused the batch as invalid. Check promoters' payout details, then send again.",
};

function refusal(error: unknown): string | null {
  if (error instanceof ProviderRefusedError) return error.message;
  if (!(error instanceof ProviderRequestError) || !error.code) return null;
  return REFUSALS[error.code] ?? null;
}

/** Gives the payouts back to the company to pay by hand, with why. */
export async function release(
  deps: PayoutSendingDeps,
  input: SendInput & {
    workspaceId: string;
    reason: string;
    madeNothingFor: string[];
  },
) {
  await deps.db.transaction((tx) => releaseUnsent(tx, input));
  deps.logger.warn(
    { batchId: input.batchId, provider: input.provider, reason: input.reason },
    "payouts not sent; back to paying by hand",
  );
}

export async function onSendError(
  deps: PayoutSendingDeps,
  input: SendInput & {
    error: unknown;
    account: PayoutAccount;
    workspaceId: string;
    now: Date;
    /** The payouts in the send the error answered, if one was out. */
    inFlight: string[];
  },
): Promise<"released"> {
  const { error, account, workspaceId, now } = input;
  const name = PROVIDER_NAMES[input.provider];
  const scope = {
    batchId: input.batchId,
    provider: input.provider,
    workspaceId,
  };
  if (error instanceof ProviderAuthError) {
    await revokePayoutAccount(deps.db, {
      accountId: account.id,
      reason: "credentials_rejected",
      at: now,
    });
    await release(deps, {
      ...scope,
      reason: `${name} stopped accepting your app's credentials. Connect ${name} again.`,
      madeNothingFor: [],
    });
    return "released";
  }
  const reason = refusal(error);
  if (!reason) {
    await noteRetrying(deps, { ...scope, error, name });
    throw error;
  }
  // The provider refused this send outright: it made nothing for it. Other
  // sends of the batch may have gone, so only this one's come back.
  await release(deps, { ...scope, reason, madeNothingFor: input.inFlight });
  return "released";
}

/** Says why payouts are still sending, while the send is retried. */
async function noteRetrying(
  deps: PayoutSendingDeps,
  input: SendInput & { error: unknown; name: string },
) {
  const code =
    input.error instanceof ProviderRequestError
      ? (input.error.code ?? String(input.error.status))
      : "no answer";
  await deps.db
    .update(payouts)
    .set({
      providerError: `${input.name} hasn't taken these yet (${code}); we keep trying. If it lasts, check ${input.name}, then settle them by hand.`,
    })
    .where(
      and(
        eq(payouts.batchId, input.batchId),
        eq(payouts.sentVia, input.provider),
        eq(payouts.status, "pending"),
        isNull(payouts.sentAt),
      ),
    );
}
