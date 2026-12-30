import { payables } from "@dop/db";
import { createPayoutBatch } from "@dop/payouts";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import { listPayoutBatches } from "../payouts/batches.ts";
import { PayableJson, PayoutBatchJson } from "../payouts/json.ts";
import { payableToJson } from "../payouts/payable.ts";

const WorkspaceParams = z.object({ workspaceId: z.string().min(1) });
const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});

export function payoutRoutes(deps: AppDeps) {
  const { db, stripe } = deps;
  const anyone = requireWorkspace(db, ["owner", "admin", "member"]);
  const managers = requireWorkspace(db, ["owner", "admin"]);

  const payable = createRoute({
    method: "get",
    path: "/v1/workspaces/{workspaceId}/payouts/payable",
    summary: "Who is owed money now, and whether they can be paid",
    middleware: [anyone] as const,
    request: { params: WorkspaceParams },
    responses: {
      200: {
        description: "One row per promoter and currency",
        content: json(z.object({ payable: z.array(PayableJson) })),
      },
      ...workspaceErrors,
    },
  });

  const create = createRoute({
    method: "post",
    path: "/v1/workspaces/{workspaceId}/payout-batches",
    summary: "Put everyone ready to be paid into a new payout batch",
    middleware: [managers] as const,
    request: { params: WorkspaceParams },
    responses: {
      201: {
        description: "The new batch",
        content: json(z.object({ batch: PayoutBatchJson })),
      },
      ...workspaceErrors,
      409: errorResponse("Nobody is ready to be paid"),
    },
  });

  const list = createRoute({
    method: "get",
    path: "/v1/workspaces/{workspaceId}/payout-batches",
    summary: "Payout batches, newest first",
    middleware: [anyone] as const,
    request: { params: WorkspaceParams },
    responses: {
      200: {
        description: "The latest batches with their payouts",
        content: json(z.object({ batches: z.array(PayoutBatchJson) })),
      },
      ...workspaceErrors,
    },
  });

  const scope = (workspaceId: string) => ({
    workspaceId,
    livemode: stripe.livemode,
  });
  const managedCurrencies = deps.managedPayouts?.terms.currencies ?? [];

  return new OpenAPIHono<AppEnv>()
    .openapi(payable, async (c) => {
      const rows = await payables(db, {
        ...scope(c.get("workspace").id),
        now: new Date(),
        managedCurrencies,
      });
      return c.json({ payable: rows.map(payableToJson) }, 200);
    })
    .openapi(create, async (c) => {
      const workspace = scope(c.get("workspace").id);
      const result = await createPayoutBatch(db, {
        ...workspace,
        userId: c.get("session").user.id,
        now: new Date(),
        managedCurrencies,
      });
      if (!result.ok) return c.json({ error: result.reason }, 409);
      const [batch] = await listPayoutBatches(db, {
        ...workspace,
        batchId: result.batchId,
        limit: 1,
      });
      if (!batch) throw new Error("created batch not found");
      return c.json({ batch }, 201);
    })
    .openapi(list, async (c) => {
      const batches = await listPayoutBatches(db, {
        ...scope(c.get("workspace").id),
        limit: 50,
      });
      return c.json({ batches }, 200);
    });
}
