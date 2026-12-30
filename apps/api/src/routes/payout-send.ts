import {
  MANAGED_SEND_MAX,
  requestPayoutSend,
  settleByHand,
} from "@dop/payouts";
import { PAYPAL_BATCH_MAX } from "@dop/providers";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { browserOnly } from "../auth/bearer.ts";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";

const dashboardOnly = errorResponse(
  "Role not allowed, or called with an API key or agent token: only a person in the dashboard can do this (api_key_not_allowed)",
);

const MAY_BE_SENT =
  "PayPal may already have this payout, and the PayPal connection it was sent through is still active, so PayPal's own answer settles it within about an hour. Record it as not sent only if PayPal has been disconnected or connected again since.";

const MANAGED_BY_SERVICE =
  "This payout is being sent by Day 1 Partner payouts, which settles it itself. Contact support if it stays stuck.";

function contracts(db: AppDeps["db"]) {
  const managers = requireWorkspace(db, ["owner", "admin"]);
  const send = createRoute({
    method: "post",
    path: "/v1/workspaces/{workspaceId}/payout-batches/{batchId}/send",
    summary: "Send a batch's PayPal or managed payouts",
    description:
      "`paypal` sends every pending PayPal payout in the batch from the company's own PayPal balance. `managed` sends every pending managed payout: the company's saved payment method is charged for them plus the service's fee, then each promoter is paid. Each is then paid, cancelled or returned as the provider reports, within about 15 minutes of it deciding. Payouts by other methods stay to pay by hand. Dashboard only: API keys and agent tokens get 403.",
    middleware: [browserOnly, managers] as const,
    request: {
      params: z.object({
        workspaceId: z.string().min(1),
        batchId: z.uuid(),
      }),
      body: {
        required: true,
        content: {
          "application/json": {
            schema: z.object({ provider: z.enum(["paypal", "managed"]) }),
          },
        },
      },
    },
    responses: {
      200: {
        description: "Queued to send",
        content: {
          "application/json": {
            schema: z.object({ queued: z.number().int() }),
          },
        },
      },
      ...workspaceErrors,
      403: dashboardOnly,
      409: errorResponse(
        "PayPal isn't connected, nothing in the batch is left to send that way, payouts are on hold while an import finishes, or a payout is more than its promoter is owed now (stale_payout, with problems)",
      ),
      503: errorResponse(
        "Automatic or managed payouts aren't offered on this install",
      ),
    },
  });
  const settle = createRoute({
    method: "post",
    path: "/v1/workspaces/{workspaceId}/payouts/{payoutId}/settle-by-hand",
    summary: "Settle a payout stuck being sent, after checking PayPal",
    description:
      "For a payout PayPal hasn't settled (its credentials stopped working, it was reconnected to another app, or it keeps refusing): `paid` records it paid, `not_sent` cancels it so it's owed again. Check PayPal first: this is the only way to settle a payout being sent by hand. `not_sent` is refused while PayPal may have the payout and the same connection is still active. Dashboard only: API keys and agent tokens get 403.",
    middleware: [browserOnly, managers] as const,
    request: {
      params: z.object({
        workspaceId: z.string().min(1),
        payoutId: z.uuid(),
      }),
      body: {
        required: true,
        content: {
          "application/json": {
            schema: z.object({ outcome: z.enum(["paid", "not_sent"]) }),
          },
        },
      },
    },
    responses: {
      204: { description: "Settled" },
      ...workspaceErrors,
      403: dashboardOnly,
      409: errorResponse(
        "The payout isn't being sent through PayPal, PayPal may already have it (payout_may_be_sent), or it's a managed payout, which only the service settles (payout_managed)",
      ),
    },
  });
  return { send, settle };
}

/**
 * Sending a batch's payouts through the company's connected PayPal, and
 * settling one stuck on its way. Both move money, so they're for a person
 * in the dashboard only: an API key or agent token gets 403.
 */
export function payoutSendRoutes(deps: AppDeps) {
  const { send, settle } = contracts(deps.db);
  return new OpenAPIHono<AppEnv>()
    .openapi(settle, async (c) => {
      const result = await settleByHand(
        deps.db,
        { boss: deps.boss, webUrl: deps.urls.web },
        {
          workspaceId: c.get("workspace").id,
          livemode: deps.stripe.livemode,
          payoutId: c.req.valid("param").payoutId,
          outcome: c.req.valid("json").outcome,
          userId: c.get("session").user.id,
          now: new Date(),
        },
      );
      if (result.ok) return c.body(null, 204);
      if (result.reason === "not_found")
        return c.json({ error: "payout_not_found" }, 404);
      if (result.reason === "managed")
        return c.json(
          { error: "payout_managed", problems: [MANAGED_BY_SERVICE] },
          409,
        );
      if (result.reason === "may_be_sent")
        return c.json(
          { error: "payout_may_be_sent", problems: [MAY_BE_SENT] },
          409,
        );
      return c.json({ error: "payout_not_sending" }, 409);
    })
    .openapi(send, async (c) => {
      const { provider } = c.req.valid("json");
      // The install-wide switch stops sending too, not only connecting.
      const offered =
        provider === "managed"
          ? deps.managedPayouts !== null
          : deps.automaticPayouts;
      if (!offered) return c.json({ error: "unavailable" }, 503);
      const result = await deps.db.transaction((tx) =>
        requestPayoutSend(tx, {
          workspaceId: c.get("workspace").id,
          livemode: deps.stripe.livemode,
          batchId: c.req.valid("param").batchId,
          provider,
          boss: deps.boss,
          now: new Date(),
          maxPerSend:
            provider === "managed" ? MANAGED_SEND_MAX : PAYPAL_BATCH_MAX,
        }),
      );
      if (!result.ok)
        return c.json(
          {
            error: result.reason,
            ...("problems" in result ? { problems: result.problems } : {}),
          },
          409,
        );
      return c.json({ queued: result.queued }, 200);
    });
}
