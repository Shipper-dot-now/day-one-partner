import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import type { AppDeps, AppEnv } from "../context.ts";
import { verifyCustomerToken } from "../embed/customer-token.ts";
import { enrollCustomer } from "../embed/enroll.ts";
import { embedSecretFor, embedSecretVersion } from "../embed/secret.ts";
import { errorResponse } from "../lib/openapi.ts";
import { MembershipJson } from "../programs/json.ts";
import { listMemberships } from "../programs/queries.ts";
import { findPublicProgram } from "../programs/store.ts";

/** How long the embedded page may use its pass before it must reload. */
const PASS_TTL_SECONDS = 2 * 60 * 60;

/** What an embed pass lets its holder see: one affiliate, nothing else. */
const Pass = z.object({
  purpose: z.literal("embed"),
  affiliateId: z.uuid(),
  userId: z.string().min(1),
  programId: z.uuid(),
  secretVersion: z.number(),
});

const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});

const bearer = (header: string | undefined) =>
  header?.startsWith("Bearer ") ? header.slice(7).trim() : null;

/**
 * The refer-a-friend page a company embeds in its own app. Its server signs
 * a short-lived token for the signed-in customer; we trade it for a pass
 * scoped to that customer's membership. No cookies: embedded pages can't
 * rely on them, and a pass never signs anyone in to Day One Partner.
 */
export function embedRoutes(deps: AppDeps) {
  const { db, auth, cipher, stateSigner } = deps;

  const session = createRoute({
    method: "post",
    path: "/v1/embed/{slug}/session",
    summary: "Trade a company-signed customer token for an embed pass",
    request: {
      params: z.object({ slug: z.string().min(1).max(64) }),
      body: {
        required: true,
        content: json(z.object({ token: z.string().min(1).max(4096) })),
      },
    },
    responses: {
      200: {
        description: "A pass for the customer's membership",
        content: json(
          z
            .object({ pass: z.string(), expiresAt: z.iso.datetime() })
            .openapi("EmbedPass"),
        ),
      },
      401: errorResponse("The token is invalid, expired or too long-lived"),
      404: errorResponse("No such program, or embedding isn't set up"),
    },
  });

  const membership = createRoute({
    method: "get",
    path: "/v1/embed/membership",
    summary: "The embedded customer's links, posts and earnings",
    request: { headers: z.object({ authorization: z.string().optional() }) },
    responses: {
      200: { description: "Their membership", content: json(MembershipJson) },
      401: errorResponse("Missing or expired pass"),
    },
  });

  return new OpenAPIHono<AppEnv>()
    .openapi(session, async (c) => {
      const now = new Date();
      const found = await findPublicProgram(db, c.req.valid("param").slug);
      const current =
        found &&
        (await embedSecretFor(db, { programId: found.program.id, cipher }));
      if (!found || !current) return c.json({ error: "embed_not_found" }, 404);

      const checked = await verifyCustomerToken(c.req.valid("json").token, {
        secret: current.secret,
        now,
      });
      if (!checked.ok) return c.json({ error: `token_${checked.reason}` }, 401);

      const affiliate = await enrollCustomer(db, {
        auth,
        program: found.program,
        customer: checked.customer,
        now,
        notifications: { boss: deps.boss, webUrl: deps.urls.web },
      });
      const pass = stateSigner.sign(
        {
          purpose: "embed",
          affiliateId: affiliate.id,
          userId: affiliate.userId,
          programId: found.program.id,
          secretVersion: current.version,
        },
        PASS_TTL_SECONDS,
      );
      const expiresAt = new Date(now.getTime() + PASS_TTL_SECONDS * 1000);
      return c.json({ pass, expiresAt: expiresAt.toISOString() }, 200);
    })
    .openapi(membership, async (c) => {
      const token = bearer(c.req.header("authorization"));
      const pass = token && stateSigner.verify(token, Pass);
      // A replaced secret ends every pass issued under the old one.
      const valid =
        pass &&
        (await embedSecretVersion(db, pass.programId)) === pass.secretVersion;
      if (!pass || !valid) return c.json({ error: "pass_invalid" }, 401);
      const [mine] = await listMemberships(db, {
        userId: pass.userId,
        affiliateId: pass.affiliateId,
        includeAwaitingConsent: true,
        livemode: deps.stripe.livemode,
        now: new Date(),
      });
      if (!mine) return c.json({ error: "pass_invalid" }, 401);
      return c.json(mine, 200);
    });
}
