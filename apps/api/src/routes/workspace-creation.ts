import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireUser } from "../auth/middleware.ts";
import { workspaceCreationRefusal } from "../auth/workspace-creation.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse } from "../lib/openapi.ts";

const WorkspaceCreationJson = z
  .object({
    allowed: z.boolean(),
    /** What to tell the person when they can't; null when they can. */
    reason: z.string().nullable(),
  })
  .openapi("WorkspaceCreation");

/**
 * Whether the signed-in user can create a workspace on this install, so the
 * dashboard can say so up front. Better Auth's own create call enforces it.
 */
export function workspaceCreationRoutes({ db, workspaceCreation }: AppDeps) {
  const creation = createRoute({
    method: "get",
    path: "/v1/me/workspace-creation",
    summary: "Whether the signed-in user can create a workspace",
    middleware: [requireUser] as const,
    responses: {
      200: {
        description: "Whether they can, and why not",
        content: { "application/json": { schema: WorkspaceCreationJson } },
      },
      401: errorResponse("Not signed in"),
    },
  });

  return new OpenAPIHono<AppEnv>().openapi(creation, async (c) => {
    const reason = await workspaceCreationRefusal(
      db,
      workspaceCreation,
      c.get("session").user.email,
    );
    return c.json({ allowed: reason === null, reason }, 200);
  });
}
