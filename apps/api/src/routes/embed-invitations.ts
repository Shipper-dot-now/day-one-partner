import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireUser } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { acceptInvitation, listInvitations } from "../embed/invitations.ts";
import { errorResponse } from "../lib/openapi.ts";

const InvitationJson = z
  .object({
    affiliateId: z.uuid(),
    companyName: z.string(),
    programName: z.string(),
  })
  .openapi("EmbedInvitation");

/**
 * Programs a company's app added the signed-in user to (by naming their
 * email), which stay out of their portal until they accept.
 */
export function embedInvitationRoutes({ db }: AppDeps) {
  const list = createRoute({
    method: "get",
    path: "/v1/me/embed-invitations",
    summary: "Programs waiting for the signed-in user to accept",
    middleware: [requireUser] as const,
    responses: {
      200: {
        description: "Waiting invitations",
        content: {
          "application/json": {
            schema: z.object({ invitations: z.array(InvitationJson) }),
          },
        },
      },
      401: errorResponse("Not signed in"),
    },
  });

  const accept = createRoute({
    method: "post",
    path: "/v1/me/embed-invitations/{affiliateId}/accept",
    summary: "Accept a program a company's app added you to",
    middleware: [requireUser] as const,
    request: { params: z.object({ affiliateId: z.uuid() }) },
    responses: {
      204: { description: "Accepted; it now shows in the portal" },
      401: errorResponse("Not signed in"),
      404: errorResponse("No such invitation"),
    },
  });

  return new OpenAPIHono<AppEnv>()
    .openapi(list, async (c) => {
      const invitations = await listInvitations(db, c.get("session").user.id);
      return c.json({ invitations }, 200);
    })
    .openapi(accept, async (c) => {
      const accepted = await acceptInvitation(db, {
        userId: c.get("session").user.id,
        affiliateId: c.req.valid("param").affiliateId,
        now: new Date(),
      });
      if (!accepted) return c.json({ error: "invitation_not_found" }, 404);
      return c.body(null, 204);
    });
}
