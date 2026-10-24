import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import type { AppDeps, AppEnv } from "../context.ts";
import { requirePass } from "../embed/pass.ts";
import { errorResponse } from "../lib/openapi.ts";
import { AffiliateOwnStatsJson, StatsQueryJson } from "../stats/json.ts";
import { prepareStats, statsSummary } from "../stats/summary.ts";

/** The embedded customer's own clicks, customers and conversion rate. */
export function embedStatsRoutes({ db, stateSigner, stripe }: AppDeps) {
  const stats = createRoute({
    method: "get",
    path: "/v1/embed/stats",
    summary: "The embedded customer's own stats",
    middleware: [requirePass(db, stateSigner)] as const,
    request: {
      headers: z.object({ authorization: z.string().optional() }),
      query: StatsQueryJson,
    },
    responses: {
      200: {
        description: "Stats",
        content: { "application/json": { schema: AffiliateOwnStatsJson } },
      },
      401: errorResponse("Missing or expired pass"),
    },
  });

  return new OpenAPIHono<AppEnv>().openapi(stats, async (c) => {
    const pass = c.get("pass");
    const body = await statsSummary(
      db,
      prepareStats({
        scope: { affiliateId: pass.affiliateId },
        params: c.req.valid("query"),
        livemode: stripe.livemode,
      }),
    );
    return c.json(body, 200);
  });
}
