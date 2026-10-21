import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import { resolveAiKey } from "../migrations/ai-credentials.ts";
import { AiProviderError } from "../migrations/ai-errors.ts";
import {
  MappingRequest,
  MappingResponse,
  suggestMapping,
} from "../migrations/ai-mapping.ts";
export function migrationMappingRoutes(deps: AppDeps) {
  const { db } = deps;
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
        const input = c.req.valid("json");
        const apiKey = await resolveAiKey(deps, {
          ...input,
          workspaceId: c.get("workspace").id,
        });
        return c.json(await suggestMapping({ ...input, apiKey }), 200);
      } catch (error) {
        return c.json(
          {
            error:
              error instanceof AiProviderError
                ? error.code
                : "provider_unavailable",
            problems: [
              error instanceof AiProviderError
                ? error.message
                : "The AI provider is unavailable. Try again or map columns manually.",
            ],
          },
          502,
        );
      }
    },
  );
}
