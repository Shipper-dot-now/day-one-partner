import { dailySeries, statsWindow, totals } from "@dop/core";
import { affiliates } from "@dop/db";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { and, eq } from "drizzle-orm";
import { requireUser, requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import {
  AffiliateOwnStatsJson,
  ProgramStatsJson,
  StatsQueryJson,
} from "../stats/json.ts";
import { moneyTotals } from "../stats/money.ts";
import {
  dailyCounts,
  type StatsQuery,
  type StatsScope,
  topAffiliates,
} from "../stats/queries.ts";

const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});

/** Clicks, referred customers and conversion rate, for companies and affiliates. */
export function statsRoutes({ db, stripe }: AppDeps) {
  const program = createRoute({
    method: "get",
    path: "/v1/workspaces/{workspaceId}/stats",
    summary: "The workspace's program stats over the last days",
    middleware: [requireWorkspace(db, ["owner", "admin", "member"])] as const,
    request: {
      params: z.object({ workspaceId: z.string().min(1) }),
      query: StatsQueryJson.extend({ programId: z.uuid().optional() }),
    },
    responses: {
      200: { description: "Stats", content: json(ProgramStatsJson) },
      ...workspaceErrors,
    },
  });

  const membership = createRoute({
    method: "get",
    path: "/v1/me/memberships/{affiliateId}/stats",
    summary: "The signed-in affiliate's own stats in one program",
    middleware: [requireUser] as const,
    request: {
      params: z.object({ affiliateId: z.uuid() }),
      query: StatsQueryJson,
    },
    responses: {
      200: { description: "Stats", content: json(AffiliateOwnStatsJson) },
      401: errorResponse("Not signed in"),
      404: errorResponse("No such membership"),
    },
  });

  /** What to count for one scope over the requested days. */
  function prepare(scope: StatsScope, params: { days: string; tz: string }) {
    const window = statsWindow({
      now: new Date(),
      days: Number(params.days),
      timeZone: params.tz,
    });
    const query: StatsQuery = {
      scope,
      livemode: stripe.livemode,
      timeZone: params.tz,
      from: window.from,
      since: window.since,
    };
    return { window: { ...window, tz: params.tz }, query };
  }

  /** The range, totals and per-day series. */
  async function summary({ window, query }: ReturnType<typeof prepare>) {
    const counts = await dailyCounts(db, query);
    const daily = dailySeries({ from: window.from, to: window.to, ...counts });
    return {
      range: { from: window.from, to: window.to, tz: window.tz },
      totals: totals(daily),
      daily,
    };
  }

  return new OpenAPIHono<AppEnv>()
    .openapi(program, async (c) => {
      const { programId, ...params } = c.req.valid("query");
      const scope = { workspaceId: c.get("workspace").id, programId };
      const prepared = prepare(scope, params);
      const [body, top, money] = await Promise.all([
        summary(prepared),
        topAffiliates(db, prepared.query),
        moneyTotals(db, { ...prepared.query, scope }),
      ]);
      return c.json({ ...body, money, topAffiliates: top }, 200);
    })
    .openapi(membership, async (c) => {
      const { affiliateId } = c.req.valid("param");
      const [mine] = await db
        .select({ id: affiliates.id })
        .from(affiliates)
        .where(
          and(
            eq(affiliates.id, affiliateId),
            eq(affiliates.userId, c.get("session").user.id),
          ),
        );
      if (!mine) return c.json({ error: "membership_not_found" }, 404);
      const body = await summary(
        prepare({ affiliateId }, c.req.valid("query")),
      );
      return c.json(body, 200);
    });
}
