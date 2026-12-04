import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse } from "../lib/openapi.ts";
import { canSignIn, siteAccount } from "../sites/account.ts";
import { redeemSiteCode, sendSiteCode } from "../sites/codes.ts";
import { issueSitePass, SITE_PASS_TTL_SECONDS } from "../sites/pass.ts";
import { activeSite, siteProgram } from "../sites/site.ts";

const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});
const params = z.object({ hostname: z.string().min(1).max(253) });
const email = z
  .email()
  .max(254)
  .transform((value) => value.toLowerCase());
/** A program's page the affiliate came from: signing in applies to it. */
const slug = z.string().min(1).max(64).optional();
const missing = errorResponse(
  "No company's pages are served on this hostname, or it has no such program",
);

const routes = {
  code: createRoute({
    method: "post",
    path: "/v1/sites/{hostname}/code",
    summary: "Email a code to sign in to a company's own affiliate portal",
    description:
      "The same answer whether or not a code went out, so it can't be used to find out who promotes the company. With `slug`, the code also applies the affiliate to that program.",
    request: {
      params,
      body: { required: true, content: json(z.object({ email, slug })) },
    },
    responses: { 204: { description: "Sent if it could be" }, 404: missing },
  }),
  session: createRoute({
    method: "post",
    path: "/v1/sites/{hostname}/session",
    summary: "Trade an emailed code for a pass to the company's portal",
    request: {
      params,
      body: {
        required: true,
        content: json(
          z.object({
            email,
            code: z.string().regex(/^\d{6}$/),
            slug,
            name: z.string().trim().max(100).optional(),
          }),
        ),
      },
    },
    responses: {
      200: {
        description: "A pass for this company's portal",
        content: json(
          z
            .object({ pass: z.string(), expiresAt: z.iso.datetime() })
            .openapi("SitePass"),
        ),
      },
      404: missing,
      422: errorResponse("Wrong or expired code (wrong_code)"),
    },
  }),
};

/**
 * Signing in to a company's affiliate portal on its own domain, with a
 * code sent to the affiliate's email: no password is ever typed on a
 * domain the company controls (docs/custom-domains.md).
 */
export function siteSignInRoutes(deps: AppDeps) {
  const { db, auth } = deps;
  const notifications = {
    boss: deps.boss,
    webUrl: deps.urls.web,
    livemode: deps.stripe.livemode,
  };
  return new OpenAPIHono<AppEnv>()
    .openapi(routes.code, async (c) => {
      const site = await activeSite(db, c.req.valid("param").hostname);
      if (!site) return c.json({ error: "site_not_found" }, 404);
      const body = c.req.valid("json");
      const program = body.slug ? await siteProgram(db, site, body.slug) : null;
      if (body.slug && !program)
        return c.json({ error: "program_not_found" }, 404);
      // Codes go to applicants, and to the company's own affiliates.
      if (program || (await canSignIn(deps, { site, email: body.email }))) {
        const page = program ? `/apply/${program.slug}` : "/dashboard";
        await sendSiteCode(deps, {
          site,
          email: body.email,
          pageUrl: `https://${site.hostname}${page}`,
          webUrl: deps.urls.web,
          now: new Date(),
        });
      }
      return c.body(null, 204);
    })
    .openapi(routes.session, async (c) => {
      const site = await activeSite(db, c.req.valid("param").hostname);
      if (!site) return c.json({ error: "site_not_found" }, 404);
      const body = c.req.valid("json");
      const program = body.slug ? await siteProgram(db, site, body.slug) : null;
      if (body.slug && !program)
        return c.json({ error: "program_not_found" }, 404);
      const now = new Date();
      const checked = await redeemSiteCode(deps, {
        site,
        email: body.email,
        code: body.code,
        now,
      });
      if (checked !== "ok") return c.json({ error: "wrong_code" }, 422);
      const userId = await siteAccount(
        { db, auth, notifications },
        { site, email: body.email, name: body.name ?? null, program, now },
      );
      if (!userId) return c.json({ error: "wrong_code" }, 422);
      const pass = issueSitePass(deps.stateSigner, {
        userId,
        workspaceId: site.workspaceId,
        hostname: site.hostname,
      });
      const expiresAt = new Date(now.getTime() + SITE_PASS_TTL_SECONDS * 1000);
      return c.json({ pass, expiresAt: expiresAt.toISOString() }, 200);
    });
}
