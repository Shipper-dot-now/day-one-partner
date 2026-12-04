import { affiliates, programs } from "@dop/db";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { and, eq } from "drizzle-orm";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse } from "../lib/openapi.ts";
import { ReceivedPayoutJson } from "../payouts/json.ts";
import { receivedPayouts } from "../payouts/profile.ts";
import { MembershipJson } from "../programs/json.ts";
import { listMemberships } from "../programs/queries.ts";
import { requireSitePass } from "../sites/pass.ts";
import { AffiliateOwnStatsJson, StatsQueryJson } from "../stats/json.ts";
import { prepareStats, statsSummary } from "../stats/summary.ts";

const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});
const params = z.object({ hostname: z.string().min(1).max(253) });
const headers = z.object({ authorization: z.string().optional() });
const signedOut = errorResponse("Missing or expired pass (pass_invalid)");

/** How many of the affiliate's payments from the company are listed. */
const PAYOUTS_SHOWN = 50;

const SitePortalJson = z
  .object({
    /** Only this company's programs. */
    memberships: z.array(MembershipJson),
    /** Payments from this company, newest first. */
    payouts: z.array(ReceivedPayoutJson),
  })
  .openapi("SitePortal");

/**
 * What an affiliate sees on a company's own domain once signed in there:
 * their memberships in that company's programs, their payments from it,
 * and their stats. Reads only (pass.ts says why).
 */
export function sitePortalRoutes(deps: AppDeps) {
  const { db, stripe } = deps;
  const pass = requireSitePass(db, deps.stateSigner);

  const portal = createRoute({
    method: "get",
    path: "/v1/sites/{hostname}/portal",
    summary: "The signed-in affiliate's portal on a company's own domain",
    middleware: [pass] as const,
    request: { params, headers },
    responses: {
      200: { description: "Their portal", content: json(SitePortalJson) },
      401: signedOut,
    },
  });

  const stats = createRoute({
    method: "get",
    path: "/v1/sites/{hostname}/affiliates/{affiliateId}/stats",
    summary: "One of the signed-in affiliate's memberships' stats",
    middleware: [pass] as const,
    request: {
      params: params.extend({ affiliateId: z.uuid() }),
      headers,
      query: StatsQueryJson,
    },
    responses: {
      200: { description: "Stats", content: json(AffiliateOwnStatsJson) },
      401: signedOut,
      404: errorResponse("Not one of theirs with this company"),
    },
  });

  return new OpenAPIHono<AppEnv>()
    .openapi(portal, async (c) => {
      const { userId, workspaceId } = c.get("sitePass");
      const now = new Date();
      const own = await db
        .select({ slug: programs.slug })
        .from(programs)
        .where(eq(programs.workspaceId, workspaceId));
      const slugs = new Set(own.map((program) => program.slug));
      const memberships = await listMemberships(db, {
        userId,
        // Proved their email to sign in, so they see what a company's app
        // set up for them too.
        includeAwaitingConsent: true,
        livemode: stripe.livemode,
        now,
      });
      const payouts = await receivedPayouts(db, {
        userId,
        livemode: stripe.livemode,
        limit: PAYOUTS_SHOWN,
        workspaceId,
      });
      return c.json(
        {
          memberships: memberships.filter((m) => slugs.has(m.program.slug)),
          payouts,
        },
        200,
      );
    })
    .openapi(stats, async (c) => {
      const { userId, workspaceId } = c.get("sitePass");
      const { affiliateId } = c.req.valid("param");
      const [mine] = await db
        .select({ id: affiliates.id })
        .from(affiliates)
        .where(
          and(
            eq(affiliates.id, affiliateId),
            eq(affiliates.userId, userId),
            eq(affiliates.workspaceId, workspaceId),
          ),
        );
      if (!mine) return c.json({ error: "affiliate_not_found" }, 404);
      const body = await statsSummary(
        db,
        prepareStats({
          scope: { affiliateId },
          params: c.req.valid("query"),
          livemode: stripe.livemode,
        }),
      );
      return c.json(body, 200);
    });
}
