import { billingMonth } from "@dop/core";
import { payoutSchedules } from "@dop/db";
import { findPayoutAccount, revokePayoutAccount } from "@dop/payouts";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { and, eq } from "drizzle-orm";
import { browserOnly } from "../auth/bearer.ts";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import {
  AutomaticPayoutsJson,
  automaticPayouts,
  PayoutAccountJson,
  payoutAccountToJson,
} from "../payouts/accounts-json.ts";
import { connectPayPal } from "../payouts/connect-paypal.ts";

const WorkspaceParams = z.object({ workspaceId: z.string().min(1) });
const unavailable = errorResponse(
  "Automatic payouts aren't offered on this install",
);

/**
 * PayPal's credentials and the schedule decide where payouts are sent from
 * and when, so only a person in the dashboard changes them: an API key or
 * agent token gets 403 (browserOnly). Reading the status stays open.
 */
function contracts(db: AppDeps["db"]) {
  const managers = requireWorkspace(db, ["owner", "admin"]);
  const status = createRoute({
    method: "get",
    path: "/v1/workspaces/{workspaceId}/automatic-payouts",
    summary: "The connected payout account and the payout schedule",
    middleware: [requireWorkspace(db, ["owner", "admin", "member"])] as const,
    request: { params: WorkspaceParams },
    responses: {
      200: {
        description: "What's connected and scheduled",
        content: { "application/json": { schema: AutomaticPayoutsJson } },
      },
      ...workspaceErrors,
    },
  });
  const connect = createRoute({
    method: "put",
    path: "/v1/workspaces/{workspaceId}/automatic-payouts/paypal",
    summary: "Connect the company's PayPal app to send payouts from",
    middleware: [browserOnly, managers] as const,
    request: {
      params: WorkspaceParams,
      body: {
        required: true,
        content: {
          "application/json": {
            schema: z.object({
              clientId: z.string().trim().min(1).max(200),
              clientSecret: z.string().trim().min(1).max(200),
            }),
          },
        },
      },
    },
    responses: {
      200: {
        description: "Connected",
        content: { "application/json": { schema: PayoutAccountJson } },
      },
      ...workspaceErrors,
      422: errorResponse(
        "PayPal refused the credentials, or hasn't enabled Payouts on the app",
      ),
      503: unavailable,
    },
  });
  const disconnect = createRoute({
    method: "delete",
    path: "/v1/workspaces/{workspaceId}/automatic-payouts/paypal",
    summary: "Disconnect PayPal",
    description:
      "Payouts already sent settle once the same PayPal app is connected again, or by hand (settle-by-hand).",
    middleware: [browserOnly, managers] as const,
    request: { params: WorkspaceParams },
    responses: {
      204: { description: "Disconnected" },
      ...workspaceErrors,
      409: errorResponse("PayPal isn't connected"),
    },
  });
  const schedule = createRoute({
    method: "put",
    path: "/v1/workspaces/{workspaceId}/automatic-payouts/schedule",
    summary: "Pay promoters automatically each month, or stop",
    description:
      "On `dayOfMonth`, everyone ready is put in a batch and sent through the connected PayPal account. `null` turns it off.",
    middleware: [browserOnly, managers] as const,
    request: {
      params: WorkspaceParams,
      body: {
        required: true,
        content: {
          "application/json": {
            schema: z.object({
              dayOfMonth: z.number().int().min(1).max(28).nullable(),
            }),
          },
        },
      },
    },
    responses: {
      200: {
        description: "Saved",
        content: { "application/json": { schema: AutomaticPayoutsJson } },
      },
      ...workspaceErrors,
      503: unavailable,
    },
  });
  return { status, connect, disconnect, schedule };
}

/** Automatic payouts: the company's PayPal account, and the schedule. */
export function payoutAccountRoutes(deps: AppDeps) {
  const { db, stripe } = deps;
  const { status, connect, disconnect, schedule } = contracts(db);
  const available = deps.automaticPayouts;
  const scope = (workspaceId: string) => ({
    workspaceId,
    livemode: stripe.livemode,
  });
  return new OpenAPIHono<AppEnv>()
    .openapi(status, async (c) =>
      c.json(
        await automaticPayouts(db, {
          ...scope(c.get("workspace").id),
          available,
        }),
        200,
      ),
    )
    .openapi(connect, async (c) => {
      if (!available) return c.json({ error: "unavailable" }, 503);
      const body = c.req.valid("json");
      const result = await connectPayPal(deps, {
        workspaceId: c.get("workspace").id,
        userId: c.get("session").user.id,
        ...body,
      });
      if (!result.ok) return c.json({ error: result.reason }, 422);
      return c.json(payoutAccountToJson(result.account), 200);
    })
    .openapi(disconnect, async (c) => {
      const account = await findPayoutAccount(db, {
        ...scope(c.get("workspace").id),
        provider: "paypal",
      });
      const ended =
        account &&
        (await revokePayoutAccount(db, {
          accountId: account.id,
          reason: "disconnected",
          at: new Date(),
        }));
      if (!ended) return c.json({ error: "not_connected" }, 409);
      return c.body(null, 204);
    })
    .openapi(schedule, async (c) => {
      const { workspaceId, livemode } = scope(c.get("workspace").id);
      const { dayOfMonth } = c.req.valid("json");
      if (dayOfMonth !== null && !available)
        return c.json({ error: "unavailable" }, 503);
      if (dayOfMonth === null) {
        await db
          .delete(payoutSchedules)
          .where(
            and(
              eq(payoutSchedules.workspaceId, workspaceId),
              eq(payoutSchedules.livemode, livemode),
            ),
          );
      } else {
        const now = new Date();
        const values = {
          dayOfMonth,
          updatedByUserId: c.get("session").user.id,
          // A day already past this month starts next month, rather than
          // paying everyone the moment it's turned on.
          ...(dayOfMonth <= now.getUTCDate()
            ? { lastRunMonth: billingMonth(now) }
            : {}),
        };
        await db
          .insert(payoutSchedules)
          .values({ workspaceId, livemode, ...values })
          .onConflictDoUpdate({
            target: [payoutSchedules.workspaceId, payoutSchedules.livemode],
            set: values,
          });
      }
      return c.json(
        await automaticPayouts(db, { workspaceId, livemode, available }),
        200,
      );
    });
}
