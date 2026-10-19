import type { StripeConnection } from "@dop/db";
import { checkRestrictedKey, StripeAccountInUseError } from "@dop/stripe";
import type { AppDeps } from "../context.ts";

export type KeyConnectResult =
  | { ok: true; connection: StripeConnection }
  | {
      ok: false;
      reason: "not_restricted" | "wrong_mode" | "invalid" | "account_in_use";
    }
  | { ok: false; reason: "missing_permissions"; missing: string[] };

/**
 * Connects a workspace with a restricted key the company created: checks it,
 * notes the account's newest event so fetching starts from now, and stores
 * the key encrypted. Replaces any earlier connection in this mode.
 */
export async function connectWithKey(
  { stripe }: Pick<AppDeps, "stripe">,
  input: { workspaceId: string; userId: string; apiKey: string },
): Promise<KeyConnectResult> {
  const apiKey = input.apiKey.trim();
  const check = await checkRestrictedKey({
    apiKey,
    livemode: stripe.livemode,
    client: stripe.clientFor,
  });
  if (!check.ok) return check;

  const newest = await stripe.clientFor(apiKey).events.list({ limit: 1 });
  try {
    const connection = await stripe.connections.saveKey({
      workspaceId: input.workspaceId,
      userId: input.userId,
      stripeAccountId: check.stripeAccountId,
      livemode: check.livemode,
      apiKey,
      eventsCursor: newest.data[0]?.id ?? null,
    });
    return { ok: true, connection };
  } catch (error) {
    if (error instanceof StripeAccountInUseError) {
      return { ok: false, reason: "account_in_use" };
    }
    throw error;
  }
}
