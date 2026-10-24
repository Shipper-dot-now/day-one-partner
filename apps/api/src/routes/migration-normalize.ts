import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import {
  NormalizedExport,
  NormalizeInput,
  normalizeExport,
} from "../migrations/normalize.ts";
import { MigrationConflict } from "../migrations/records.ts";

export function migrationNormalizeRoutes({ db }: AppDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.use(
    "/v1/workspaces/:workspaceId/migrations/normalize",
    bodyLimit({ maxSize: 2_000_000 }),
  );
  return app.openapi(
    createRoute({
      method: "post",
      path: "/v1/workspaces/{workspaceId}/migrations/normalize",
      summary: "Map a competitor CSV or JSON export to import records",
      middleware: [requireWorkspace(db, ["owner", "admin"])] as const,
      request: {
        params: z.object({ workspaceId: z.string().min(1) }),
        body: {
          required: true,
          content: { "application/json": { schema: NormalizeInput } },
        },
      },
      responses: {
        200: {
          description: "Validated records for preview",
          content: { "application/json": { schema: NormalizedExport } },
        },
        ...workspaceErrors,
        409: errorResponse("Export needs column mapping or history"),
        413: errorResponse("File too large"),
      },
    }),
    (c) => {
      try {
        return c.json(normalizeExport(c.req.valid("json")), 200);
      } catch (error) {
        if (error instanceof MigrationConflict)
          return c.json(
            { error: "invalid_export", problems: [error.message] },
            409,
          );
        throw error;
      }
    },
  );
}
