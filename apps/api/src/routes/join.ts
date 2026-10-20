import { commissionRuleOf } from "@dop/db";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireUser } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse } from "../lib/openapi.ts";
import { ruleToJson } from "../programs/convert.ts";
import { applyToProgram } from "../programs/enrollment.ts";
import { MembershipJson, PublicProgramJson } from "../programs/json.ts";
import { listMemberships } from "../programs/queries.ts";
import { findPublicProgram } from "../programs/store.ts";

const SlugParams = z.object({ slug: z.string().min(1).max(64) });
const notFound = errorResponse("No such program");

/** The public sign-up page's endpoints, and an affiliate's own programs. */
export function joinRoutes(deps: AppDeps) {
  const { db } = deps;

  const program = createRoute({
    method: "get",
    path: "/v1/programs/{slug}",
    summary: "What a program's public sign-up page shows",
    request: { params: SlugParams },
    responses: {
      200: {
        description: "The program",
        content: { "application/json": { schema: PublicProgramJson } },
      },
      404: notFound,
    },
  });

  const apply = createRoute({
    method: "post",
    path: "/v1/programs/{slug}/applications",
    summary: "Apply to a program as the signed-in user",
    middleware: [requireUser] as const,
    request: {
      params: SlugParams,
      body: {
        required: true,
        content: {
          "application/json": {
            schema: z.object({
              note: z.string().trim().max(1000).optional(),
            }),
          },
        },
      },
    },
    responses: {
      200: {
        description: "The membership: approved at once on auto-approval",
        content: { "application/json": { schema: MembershipJson } },
      },
      401: errorResponse("Not signed in"),
      404: notFound,
    },
  });

  const memberships = createRoute({
    method: "get",
    path: "/v1/me/memberships",
    summary: "Programs the signed-in user has joined or applied to",
    middleware: [requireUser] as const,
    responses: {
      200: {
        description: "Newest first",
        content: {
          "application/json": {
            schema: z.object({ memberships: z.array(MembershipJson) }),
          },
        },
      },
      401: errorResponse("Not signed in"),
    },
  });

  return new OpenAPIHono<AppEnv>()
    .openapi(program, async (c) => {
      const found = await findPublicProgram(db, c.req.valid("param").slug);
      if (!found) return c.json({ error: "program_not_found" }, 404);
      return c.json(
        {
          name: found.program.name,
          companyName: found.companyName,
          websiteUrl: found.program.websiteUrl,
          approval: found.program.approval,
          commission: ruleToJson(commissionRuleOf(found.program)),
        },
        200,
      );
    })
    .openapi(apply, async (c) => {
      const found = await findPublicProgram(db, c.req.valid("param").slug);
      if (!found) return c.json({ error: "program_not_found" }, 404);
      const { user } = c.get("session");
      const affiliate = await applyToProgram(
        db,
        {
          program: found.program,
          user: { id: user.id, name: user.name },
          note: c.req.valid("json").note || null,
          now: new Date(),
        },
        { boss: deps.boss, webUrl: deps.urls.web },
      );
      const [membership] = await listMemberships(db, {
        userId: user.id,
        affiliateId: affiliate.id,
        livemode: deps.stripe.livemode,
        now: new Date(),
      });
      if (!membership) throw new Error("New membership missing");
      return c.json(membership, 200);
    })
    .openapi(memberships, async (c) => {
      const mine = await listMemberships(db, {
        userId: c.get("session").user.id,
        livemode: deps.stripe.livemode,
        now: new Date(),
      });
      return c.json({ memberships: mine }, 200);
    });
}
