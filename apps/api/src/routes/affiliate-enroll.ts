import { referralLink } from "@dop/core";
import { referralCodes } from "@dop/db";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { asc, eq } from "drizzle-orm";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { customerOf } from "../embed/customer-token.ts";
import { enrollCustomer } from "../embed/enroll.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import { findProgram } from "../programs/store.ts";

const EnrolledAffiliateJson = z
  .object({
    id: z.uuid(),
    status: z.enum(["pending", "approved", "rejected", "suspended"]),
    /** Their referral code and link; null unless they're approved. */
    code: z.string().nullable(),
    link: z.url().nullable(),
  })
  .openapi("EnrolledAffiliate");

/**
 * Makes one of the company's own customers an affiliate from its server,
 * such as at sign-up, so every customer has a referral link. The same
 * enrollment as the refer-a-friend embed, without the page.
 */
export function affiliateEnrollRoutes(deps: AppDeps) {
  const { db } = deps;

  const enroll = createRoute({
    method: "post",
    path: "/v1/workspaces/{workspaceId}/programs/{programId}/affiliates",
    summary: "Make one of your customers an affiliate",
    description:
      "Enrolls a customer of yours in the program, approved because you vouch for them, and returns their referral link. They never sign up with us and get no email. Sending the same `externalId` again returns the same affiliate, so it is safe to retry. If you rejected or suspended them before, that stands.",
    middleware: [requireWorkspace(db, ["owner", "admin"])] as const,
    request: {
      params: z.object({
        workspaceId: z.string().min(1),
        programId: z.uuid(),
      }),
      body: {
        required: true,
        content: {
          "application/json": {
            schema: z.object({
              /** The customer's id in your app; must never change. */
              externalId: z.string().trim().min(1).max(200),
              email: z.email().max(254),
              name: z.string().trim().max(100).optional(),
            }),
          },
        },
      },
    },
    responses: {
      200: {
        description: "The customer's affiliate",
        content: { "application/json": { schema: EnrolledAffiliateJson } },
      },
      ...workspaceErrors,
      404: errorResponse("No such program"),
    },
  });

  return new OpenAPIHono<AppEnv>().openapi(enroll, async (c) => {
    const found = await findProgram(db, {
      workspaceId: c.get("workspace").id,
      programId: c.req.valid("param").programId,
    });
    if (!found) return c.json({ error: "program_not_found" }, 404);
    const affiliate = await enrollCustomer(db, {
      auth: deps.auth,
      program: found.program,
      customer: customerOf(c.req.valid("json")),
      now: new Date(),
      notifications: {
        boss: deps.boss,
        webUrl: deps.urls.web,
        livemode: deps.stripe.livemode,
      },
    });
    const [first] =
      affiliate.status === "approved"
        ? await db
            .select({ code: referralCodes.code })
            .from(referralCodes)
            .where(eq(referralCodes.affiliateId, affiliate.id))
            .orderBy(asc(referralCodes.createdAt), asc(referralCodes.id))
            .limit(1)
        : [];
    const code = first?.code ?? null;
    return c.json(
      {
        id: affiliate.id,
        status: affiliate.status,
        code,
        link: code ? referralLink(found.program.websiteUrl, code) : null,
      },
      200,
    );
  });
}
