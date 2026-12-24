import { ADJUSTMENT_REASON_MAX } from "@dop/core";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { browserOnly } from "../auth/bearer.ts";
import { requireWorkspace } from "../auth/middleware.ts";
import { type AdjustResult, adjustCommission } from "../commissions/adjust.ts";
import { adjustmentsOf } from "../commissions/adjustments.ts";
import { CommissionAdjustmentJson } from "../commissions/detail-json.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { MoneyJson } from "../lib/money-json.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";

const AdjustmentRequest = z
  .object({
    /** Made by the caller, once per adjustment: a retry sends it again. */
    id: z.uuid(),
    amount: z.object({
      /** Signed minor units: negative lowers the commission. */
      amount: z
        .string()
        .regex(/^-?[1-9]\d{0,17}$/, "A non-zero whole number of minor units"),
      currency: MoneyJson.shape.currency,
    }),
    reason: z.string().trim().min(1).max(ADJUSTMENT_REASON_MAX),
  })
  .openapi("CommissionAdjustmentRequest");

type Refusal = Extract<AdjustResult, { ok: false }>["reason"];

/** What each refusal tells the company, and its status. */
const refusals: Record<
  Exclude<Refusal, "not_found">,
  { status: 409 | 422; problem: string }
> = {
  id_conflict: {
    status: 409,
    problem:
      "This adjustment id was already used for a different change. Start a new adjustment.",
  },
  superseded: {
    status: 409,
    problem:
      "An earlier sale replaced this commission. It can no longer be adjusted.",
  },
  rejected: {
    status: 409,
    problem: "A rejected commission can't be adjusted.",
  },
  below_zero: {
    status: 409,
    problem:
      "That would take the commission below zero. Lower it by no more than what's left of it.",
  },
  currency_mismatch: {
    status: 422,
    problem: "Adjust a commission in its own currency.",
  },
  zero: { status: 422, problem: "Enter an amount other than zero." },
};

export function commissionAdjustmentRoutes(deps: AppDeps) {
  const { db, stripe } = deps;
  const adjust = createRoute({
    method: "post",
    path: "/v1/workspaces/{workspaceId}/commissions/{commissionId}/adjustments",
    summary: "Adjust a commission's amount by hand",
    description:
      "Adds a signed change to the commission, with a reason, as a new ledger entry: nothing already recorded changes. The adjustment is pending, held or due as the commission is. What's left of the commission can't go below zero, and rejected or superseded commissions can't be adjusted. Send the same id to retry safely. Dashboard only: API keys and agent tokens get 403.",
    // Changes what an affiliate is paid: a person in the dashboard only.
    middleware: [
      browserOnly,
      requireWorkspace(db, ["owner", "admin"]),
    ] as const,
    request: {
      params: z.object({
        workspaceId: z.string().min(1),
        commissionId: z.uuid(),
      }),
      body: {
        required: true,
        content: { "application/json": { schema: AdjustmentRequest } },
      },
    },
    responses: {
      201: {
        description: "The adjustment (the same one when the id is retried)",
        content: { "application/json": { schema: CommissionAdjustmentJson } },
      },
      ...workspaceErrors,
      404: errorResponse("No such workspace or commission"),
      409: errorResponse("The commission can't take this adjustment"),
      422: errorResponse("The amount can't be used for this commission"),
    },
  });

  return new OpenAPIHono<AppEnv>().openapi(adjust, async (c) => {
    const body = c.req.valid("json");
    const caller = c.get("session").user;
    const result = await adjustCommission(deps, {
      workspaceId: c.get("workspace").id,
      commissionId: c.req.valid("param").commissionId,
      livemode: stripe.livemode,
      id: body.id,
      amount: BigInt(body.amount.amount),
      currency: body.amount.currency,
      reason: body.reason,
      userId: caller.id,
    });
    if (result.ok) {
      const { workspaceId, commissionId, id } = result.adjustment;
      const [json] = await adjustmentsOf(db, { workspaceId, commissionId, id });
      if (!json) throw new Error("The adjustment can't be read back");
      return c.json(json, 201);
    }
    if (result.reason === "not_found")
      return c.json({ error: "commission_not_found" }, 404);
    const { status, problem } = refusals[result.reason];
    return c.json({ error: result.reason, problems: [problem] }, status);
  });
}
