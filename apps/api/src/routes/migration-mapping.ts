import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import {
  MappingRequest,
  MappingResponse,
  suggestMapping,
} from "../migrations/ai-mapping.ts";
export function migrationMappingRoutes({ db }: AppDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.use(
    "/v1/workspaces/:workspaceId/migrations/mapping",
    bodyLimit({ maxSize: 25_000 }),
  );
  return app.openapi(
    createRoute({
      method: "post",
      path: "/v1/workspaces/{workspaceId}/migrations/mapping",
      summary:
        "Suggest column mappings using a company-supplied AI provider key",
      middleware: [requireWorkspace(db, ["owner", "admin"])] as const,
      request: {
        params: z.object({ workspaceId: z.string().min(1) }),
        body: {
          required: true,
          content: { "application/json": { schema: MappingRequest } },
        },
      },
      responses: {
        200: {
          description: "Suggestions for review, never automatic imports",
          content: { "application/json": { schema: MappingResponse } },
        },
        ...workspaceErrors,
        413: errorResponse("Headers too large"),
        502: errorResponse("AI provider unavailable"),
      },
    }),
    async (c) => {
      try {
        return c.json(await suggestMapping(c.req.valid("json")), 200);
      } catch {
        return c.json(
          {
            error: "mapping_unavailable",
            problems: [
              "Check the AI provider key, model access and quota, or map the columns manually.",
            ],
          },
          502,
        );
      }
    },
  );
}
