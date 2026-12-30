import { PAYOUT_FILE_FORMATS } from "@dop/core";
import { cancelPayout, markPayoutsPaid, returnPayout } from "@dop/payouts";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import { exportPayoutBatch } from "../payouts/export.ts";

const WorkspaceParams = z.object({ workspaceId: z.string().min(1) });
const BatchParams = WorkspaceParams.extend({ batchId: z.uuid() });
const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});

/** The routes' contracts; only owners and admins pay promoters. */
function contracts(managers: ReturnType<typeof requireWorkspace>) {
  const file = createRoute({
    method: "get",
    path: "/v1/workspaces/{workspaceId}/payout-batches/{batchId}/files/{format}",
    summary: "Download one currency of a batch to pay with",
    middleware: [managers] as const,
    request: {
      params: BatchParams.extend({ format: z.enum(PAYOUT_FILE_FORMATS) }),
      query: z.object({ currency: z.string().regex(/^[A-Z]{3}$/) }),
    },
    responses: {
      200: {
        description: "A CSV file",
        content: { "text/csv": { schema: z.string() } },
      },
      ...workspaceErrors,
      409: errorResponse("A pending payout exceeds the amount now due"),
      422: errorResponse("Too many payouts for the provider's file"),
    },
  });

  const paid = createRoute({
    method: "post",
    path: "/v1/workspaces/{workspaceId}/payout-batches/{batchId}/paid",
    summary: "Record that a batch's payouts were sent",
    description:
      "Marks pending payouts paid. Managed payouts are left out: only the payout service pays and settles them.",
    middleware: [managers] as const,
    request: {
      params: BatchParams,
      body: {
        required: true,
        content: json(
          z.object({
            /** Only these payouts; every pending one in the batch if absent. */
            payoutIds: z.array(z.uuid()).min(1).max(1000).optional(),
          }),
        ),
      },
    },
    responses: {
      200: {
        description: "How many payouts were marked paid",
        content: json(z.object({ paid: z.number().int() })),
      },
      ...workspaceErrors,
      409: errorResponse("Payouts are held until source payouts are off"),
    },
  });

  const cancel = createRoute({
    method: "post",
    path: "/v1/workspaces/{workspaceId}/payouts/{payoutId}/cancel",
    summary: "Drop a payout that won't be sent",
    middleware: [managers] as const,
    request: { params: WorkspaceParams.extend({ payoutId: z.uuid() }) },
    responses: {
      204: { description: "Cancelled; the money is payable again" },
      ...workspaceErrors,
      409: errorResponse(
        "The payout was already paid or cancelled, or is being sent through PayPal or Wise",
      ),
    },
  });
  const returned = createRoute({
    method: "post",
    path: "/v1/workspaces/{workspaceId}/payouts/{payoutId}/returned",
    summary: "Record that a paid payout came back; its amount is owed again",
    middleware: [managers] as const,
    request: { params: WorkspaceParams.extend({ payoutId: z.uuid() }) },
    responses: {
      204: { description: "Recorded; the money is payable again" },
      ...workspaceErrors,
      409: errorResponse(
        "The payout isn't marked paid, or was sent through PayPal, which reports returns itself",
      ),
    },
  });
  return { file, paid, cancel, returned };
}

/** Paying a batch: download its files, then record what was sent. */
export function payoutBatchRoutes(deps: AppDeps) {
  const { db, stripe } = deps;
  const { file, paid, cancel, returned } = contracts(
    requireWorkspace(db, ["owner", "admin"]),
  );
  const notifications = { boss: deps.boss, webUrl: deps.urls.web };
  const scope = (workspaceId: string) => ({
    workspaceId,
    livemode: stripe.livemode,
  });

  return new OpenAPIHono<AppEnv>()
    .openapi(file, async (c) => {
      const { batchId, format } = c.req.valid("param");
      const result = await exportPayoutBatch(db, {
        ...scope(c.get("workspace").id),
        batchId,
        format,
        currency: c.req.valid("query").currency,
      });
      if (!result.ok) {
        if (result.reason === "stale_payout")
          return c.json(
            { error: result.reason, problems: result.problems },
            409,
          );
        return result.reason === "too_many"
          ? c.json({ error: "too_many_payouts" }, 422)
          : c.json({ error: "payouts_not_found" }, 404);
      }
      return c.body(result.file.body, 200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${result.file.fileName}"`,
      });
    })
    .openapi(paid, async (c) => {
      const result = await markPayoutsPaid(db, notifications, {
        ...scope(c.get("workspace").id),
        batchId: c.req.valid("param").batchId,
        payoutIds: c.req.valid("json").payoutIds,
        userId: c.get("session").user.id,
        now: new Date(),
      });
      if (!result.ok) {
        if (result.reason === "migration_payout_hold")
          return c.json({ error: result.reason }, 409);
        return c.json({ error: "batch_not_found" }, 404);
      }
      return c.json({ paid: result.paid }, 200);
    })
    .openapi(cancel, async (c) => {
      const result = await cancelPayout(db, notifications, {
        ...scope(c.get("workspace").id),
        payoutId: c.req.valid("param").payoutId,
        now: new Date(),
      });
      if (result.ok) return c.body(null, 204);
      if (result.reason === "not_pending")
        return c.json({ error: "payout_not_pending" }, 409);
      if (result.reason === "being_sent")
        return c.json({ error: "payout_being_sent" }, 409);
      return c.json({ error: "payout_not_found" }, 404);
    })
    .openapi(returned, async (c) => {
      const result = await returnPayout(db, notifications, {
        ...scope(c.get("workspace").id),
        payoutId: c.req.valid("param").payoutId,
        now: new Date(),
      });
      if (result.ok) return c.body(null, 204);
      if (result.reason === "not_paid")
        return c.json({ error: "payout_not_paid" }, 409);
      if (result.reason === "provider_settles")
        return c.json({ error: "payout_sent_with_provider" }, 409);
      return c.json({ error: "payout_not_found" }, 404);
    });
}
