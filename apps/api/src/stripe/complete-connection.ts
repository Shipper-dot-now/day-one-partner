import { queueUsageRecount } from "@dop/queue";
import { StripeAccountInUseError, StripeOAuthError } from "@dop/stripe";
import { z } from "zod";
import { workspaceRoles } from "../auth/middleware.ts";
import type { AppDeps } from "../context.ts";

// The signer is shared with other signed tokens; the purpose keeps one kind
// from being accepted as another.
const ConnectState = z.object({
  purpose: z.literal("stripe-connect"),
  workspaceId: z.string(),
  userId: z.string(),
});

export type ConnectOutcome =
  | { ok: true; workspaceId: string }
  | { ok: false; workspaceId: string | null; reason: ConnectFailure };

export type ConnectFailure =
  | "invalid_state"
  | "session_mismatch"
  | "forbidden"
  | "denied"
  | "mode_mismatch"
  | "account_in_use"
  | "oauth_failed"
  | "app_disabled";

/**
 * Finishes a Stripe App install: proves the redirect belongs to a connect
 * this same user started for a workspace they still administer, exchanges
 * the one-time code and stores the connection.
 */
export async function completeStripeConnection(
  deps: Pick<AppDeps, "boss" | "db" | "logger" | "stateSigner" | "stripe">,
  input: {
    query: {
      code?: string | undefined;
      state?: string | undefined;
      error?: string | undefined;
    };
    userId: string | undefined;
    requestId: string;
  },
): Promise<ConnectOutcome> {
  const { db, logger, stateSigner, stripe } = deps;
  if (!stripe.appEnabled)
    return { ok: false, workspaceId: null, reason: "app_disabled" };
  const state = input.query.state
    ? stateSigner.verify(input.query.state, ConnectState)
    : null;
  if (!state) return { ok: false, workspaceId: null, reason: "invalid_state" };

  const fail = (reason: ConnectFailure): ConnectOutcome => {
    logger.warn(
      { requestId: input.requestId, workspaceId: state.workspaceId, reason },
      "stripe connect failed",
    );
    return { ok: false, workspaceId: state.workspaceId, reason };
  };

  if (input.userId !== state.userId) return fail("session_mismatch");
  const roles = await workspaceRoles(db, state.workspaceId, state.userId);
  if (!roles.some((role) => role === "owner" || role === "admin"))
    return fail("forbidden");
  if (input.query.error || !input.query.code) return fail("denied");

  try {
    const token = await stripe.oauth.exchangeCode(input.query.code);
    if (token.livemode !== stripe.livemode) return fail("mode_mismatch");
    await stripe.connections.save({
      workspaceId: state.workspaceId,
      userId: state.userId,
      token,
    });
  } catch (error) {
    if (error instanceof StripeAccountInUseError) return fail("account_in_use");
    if (error instanceof StripeOAuthError) {
      logger.error(
        { err: error, requestId: input.requestId },
        "stripe token exchange failed",
      );
      return fail("oauth_failed");
    }
    throw error;
  }

  // Its MRR shows on Billing from the start.
  await queueUsageRecount(deps.boss, state.workspaceId);
  logger.info(
    { requestId: input.requestId, workspaceId: state.workspaceId },
    "stripe connected",
  );
  return { ok: true, workspaceId: state.workspaceId };
}
