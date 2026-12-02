import { requestPayoutSend, settleByHand } from "@dop/payouts";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";

/** Sending a batch's payouts through the company's connected PayPal. */
export function payoutSendRoutes(deps: AppDeps) {
  const send = createRoute({
    method: "post",
    path: "/v1/workspaces/{workspaceId}/payout-batches/{batchId}/send",
    summary: "Send a batch's PayPal payouts through the connected account",
    description:
      "Sends every pending PayPal payout in the batch from the company's own PayPal balance. Each is then paid, cancelled or returned as PayPal reports, within about 15 minutes of PayPal deciding. Payouts by other methods stay to pay by hand.",
    middleware: [requireWorkspace(deps.db, ["owner", "admin"])] as const,
    request: {
      params: z.object({
        workspaceId: z.string().min(1),
        batchId: z.uuid(),
      }),
      body: {
        required: true,
        content: {
          "application/json": {
            schema: z.object({ provider: z.enum(["paypal"]) }),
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
      409: errorResponse(
        "PayPal isn't connected, nothing in the batch is left to send that way, or payouts are on hold while an import finishes",
      ),
      503: errorResponse("Automatic payouts aren't offered on this install"),
    },
  });
  const settle = createRoute({
    method: "post",
    path: "/v1/workspaces/{workspaceId}/payouts/{payoutId}/settle-by-hand",
    summary: "Settle a payout stuck being sent, after checking PayPal",
    description:
      "For a payout PayPal hasn't settled (its credentials stopped working, it was reconnected to another app, or it keeps refusing): `paid` records it paid, `not_sent` cancels it so it's owed again. Check PayPal first: this is the only way to settle a payout being sent by hand.",
    middleware: [requireWorkspace(deps.db, ["owner", "admin"])] as const,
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
      409: errorResponse("The payout isn't being sent through PayPal"),
    },
  });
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
      return c.json({ error: "payout_not_sending" }, 409);
    })
    .openapi(send, async (c) => {
      // The install-wide switch stops sending too, not only connecting.
      if (!deps.automaticPayouts) return c.json({ error: "unavailable" }, 503);
      const result = await deps.db.transaction((tx) =>
        requestPayoutSend(tx, {
          workspaceId: c.get("workspace").id,
          livemode: deps.stripe.livemode,
          batchId: c.req.valid("param").batchId,
          provider: c.req.valid("json").provider,
          boss: deps.boss,
          now: new Date(),
        }),
      );
      if (!result.ok) return c.json({ error: result.reason }, 409);
      return c.json({ queued: result.queued }, 200);
    });
}
