import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import {
  removeAffiliateRate,
  setAffiliateRate,
} from "../programs/affiliate-rate.ts";
import { ruleFromJson, ruleToJson } from "../programs/convert.ts";
import { CommissionRuleJson } from "../programs/json.ts";

const AffiliateParams = z.object({
  workspaceId: z.string().min(1),
  affiliateId: z.uuid(),
});
const path = "/v1/workspaces/{workspaceId}/affiliates/{affiliateId}/commission";

/** An affiliate's custom rate, which replaces their program's rule. */
export function affiliateRateRoutes(deps: AppDeps) {
  const { db } = deps;
  const rateDeps = { db, boss: deps.boss, livemode: deps.stripe.livemode };
  const managers = requireWorkspace(db, ["owner", "admin"]);

  const set = createRoute({
    method: "put",
    path,
    summary: "Give an affiliate a custom commission rate",
    description:
      "Replaces the program's rule for the commissions this affiliate earns from now on. Commissions already earned keep the rule they were worked out with.",
    middleware: [managers] as const,
    request: {
      params: AffiliateParams,
      body: {
        required: true,
        content: { "application/json": { schema: CommissionRuleJson } },
      },
    },
    responses: {
      200: {
        description: "The affiliate's custom rate",
        content: { "application/json": { schema: CommissionRuleJson } },
      },
      ...workspaceErrors,
      404: errorResponse("No such workspace or affiliate"),
      422: errorResponse("The commission rule can't be used"),
    },
  });

  const remove = createRoute({
    method: "delete",
    path,
    summary: "Put an affiliate back on their program's rate",
    middleware: [managers] as const,
    request: { params: AffiliateParams },
    responses: {
      204: { description: "The affiliate earns the program's rule again" },
      ...workspaceErrors,
      404: errorResponse("No such workspace or affiliate"),
    },
  });

  return new OpenAPIHono<AppEnv>()
    .openapi(set, async (c) => {
      const rule = ruleFromJson(c.req.valid("json"));
      const result = await setAffiliateRate(rateDeps, {
        workspaceId: c.get("workspace").id,
        affiliateId: c.req.valid("param").affiliateId,
        userId: c.get("session").user.id,
        rule,
      });
      if (result.ok) return c.json(ruleToJson(rule), 200);
      if (result.reason === "invalid_commission") {
        return c.json({ error: result.reason, problems: result.problems }, 422);
      }
      return c.json({ error: "affiliate_not_found" }, 404);
    })
    .openapi(remove, async (c) => {
      const removed = await removeAffiliateRate(rateDeps, {
        workspaceId: c.get("workspace").id,
        affiliateId: c.req.valid("param").affiliateId,
      });
      if (removed) return c.body(null, 204);
      return c.json({ error: "affiliate_not_found" }, 404);
    });
}
