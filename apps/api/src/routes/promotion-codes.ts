import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import {
  assignPromotionCode,
  disableAssignment,
  listAssignments,
} from "../promotion-codes/manage.ts";

const Params = z.object({
  workspaceId: z.string().min(1),
  affiliateId: z.uuid(),
});
const AssignmentJson = z
  .object({
    id: z.uuid(),
    affiliateId: z.uuid(),
    stripePromotionCodeId: z.string(),
    code: z.string(),
    livemode: z.boolean(),
    assignedAt: z.iso.datetime(),
    disabledAt: z.iso.datetime().nullable(),
  })
  .openapi("PromotionCodeAssignment");
const path =
  "/v1/workspaces/{workspaceId}/affiliates/{affiliateId}/promotion-codes";
const json = (
  assignment: Awaited<ReturnType<typeof listAssignments>>[number],
) => ({
  id: assignment.id,
  affiliateId: assignment.affiliateId,
  stripePromotionCodeId: assignment.stripePromotionCodeId,
  code: assignment.code,
  livemode: assignment.livemode,
  assignedAt: assignment.assignedAt.toISOString(),
  disabledAt: assignment.disabledAt?.toISOString() ?? null,
});

function routes(deps: AppDeps) {
  const list = createRoute({
    method: "get",
    path,
    summary: "An affiliate's assigned Stripe promotion codes",
    middleware: [
      requireWorkspace(deps.db, ["owner", "admin", "member"]),
    ] as const,
    request: { params: Params },
    responses: {
      200: {
        description: "Assigned codes in the connected mode",
        content: {
          "application/json": {
            schema: z.object({ assignments: z.array(AssignmentJson) }),
          },
        },
      },
      ...workspaceErrors,
    },
  });
  const assign = createRoute({
    method: "post",
    path,
    summary: "Assign an existing Stripe promotion code",
    middleware: [requireWorkspace(deps.db, ["owner", "admin"])] as const,
    request: {
      params: Params,
      body: {
        required: true,
        content: {
          "application/json": {
            schema: z.object({
              promotionCodeId: z
                .string()
                .regex(/^promo_[A-Za-z0-9]+$/)
                .max(255),
            }),
          },
        },
      },
    },
    responses: {
      201: {
        description: "Code assigned",
        content: { "application/json": { schema: AssignmentJson } },
      },
      ...workspaceErrors,
      409: errorResponse("Code cannot be assigned"),
    },
  });
  const disable = createRoute({
    method: "delete",
    path: `${path}/{assignmentId}`,
    summary: "Stop new attribution from a promotion code",
    middleware: [requireWorkspace(deps.db, ["owner", "admin"])] as const,
    request: { params: Params.extend({ assignmentId: z.uuid() }) },
    responses: {
      204: {
        description:
          "Assignment disabled; existing customers keep their attribution",
      },
      ...workspaceErrors,
    },
  });
  return { list, assign, disable };
}

export function promotionCodeRoutes(deps: AppDeps) {
  const { list, assign, disable } = routes(deps);
  return new OpenAPIHono<AppEnv>()
    .openapi(list, async (c) => {
      const assignments = await listAssignments(deps.db, {
        ...c.req.valid("param"),
        livemode: deps.stripe.livemode,
      });
      return c.json({ assignments: assignments.map(json) }, 200);
    })
    .openapi(assign, async (c) => {
      const result = await assignPromotionCode(
        deps,
        { ...c.req.valid("param"), livemode: deps.stripe.livemode },
        c.req.valid("json").promotionCodeId,
      );
      if ("error" in result) return c.json({ error: result.error }, 409);
      return c.json(json(result.assignment), 201);
    })
    .openapi(disable, async (c) => {
      const params = c.req.valid("param");
      const assignment = await disableAssignment(
        deps.db,
        { ...params, livemode: deps.stripe.livemode },
        params.assignmentId,
      );
      if (!assignment) return c.json({ error: "assignment_not_found" }, 404);
      return c.body(null, 204);
    });
}
