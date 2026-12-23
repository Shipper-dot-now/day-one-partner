import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireUser } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse } from "../lib/openapi.ts";
import { payoutCompanies, shareWithCompany } from "../payouts/companies.ts";
import { PayoutCompanyJson } from "../payouts/json.ts";

/**
 * Which companies may see where the signed-in affiliate is paid. A company
 * they joined themselves can; one that only named their email can't, until
 * they say yes here.
 */
export function payoutCompanyRoutes({ db }: AppDeps) {
  const list = createRoute({
    method: "get",
    path: "/v1/me/payout-companies",
    summary: "Which companies can see the signed-in promoter's payout details",
    middleware: [requireUser] as const,
    responses: {
      200: {
        description: "The companies they promote, by name",
        content: {
          "application/json": {
            schema: z.object({ companies: z.array(PayoutCompanyJson) }),
          },
        },
      },
      401: errorResponse("Not signed in"),
    },
  });

  const share = createRoute({
    method: "post",
    path: "/v1/me/payout-companies/{workspaceId}/share",
    summary: "Let a company pay the signed-in promoter at their own details",
    middleware: [requireUser] as const,
    request: { params: z.object({ workspaceId: z.string().min(1) }) },
    responses: {
      204: { description: "Shared; it also sees later changes" },
      401: errorResponse("Not signed in"),
      404: errorResponse("Not a company they promote"),
    },
  });

  return new OpenAPIHono<AppEnv>()
    .openapi(list, async (c) => {
      const companies = await payoutCompanies(db, c.get("session").user.id);
      return c.json({ companies }, 200);
    })
    .openapi(share, async (c) => {
      const shared = await shareWithCompany(db, {
        userId: c.get("session").user.id,
        workspaceId: c.req.valid("param").workspaceId,
        now: new Date(),
      });
      if (!shared) return c.json({ error: "company_not_found" }, 404);
      return c.body(null, 204);
    });
}
