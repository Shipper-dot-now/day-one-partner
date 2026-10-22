import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import {
  ExportColumns,
  NormalizeInput,
  parseExport,
} from "../migrations/normalize.ts";
import { MigrationConflict } from "../migrations/records.ts";

export function migrationColumnRoutes({ db }: AppDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.use(
    "/v1/workspaces/:workspaceId/migrations/columns",
    bodyLimit({ maxSize: 2_000_000 }),
  );
  return app.openapi(
    createRoute({
      method: "post",
      path: "/v1/workspaces/{workspaceId}/migrations/columns",
      summary: "Read export headers and record count without importing",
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
          description: "File columns for mapping",
          content: { "application/json": { schema: ExportColumns } },
        },
        ...workspaceErrors,
        409: errorResponse("Invalid export"),
        413: errorResponse("File too large"),
      },
    }),
    (c) => {
      try {
        const rows = parseExport(c.req.valid("json"));
        if (!rows.length)
          throw new MigrationConflict(
            "This file has no records. Choose a populated export.",
          );
        return c.json(
          { headers: headerPaths(rows[0] ?? {}), records: rows.length },
          200,
        );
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
function headerPaths(
  row: Record<string, unknown>,
  prefix = "",
  depth = 0,
): string[] {
  return Object.entries(row)
    .flatMap(([key, value]) => {
      const path = prefix ? `${prefix}.${key}` : key;
      const nested = z.record(z.string(), z.unknown()).safeParse(value);
      return nested.success && depth < 3
        ? headerPaths(nested.data, path, depth + 1)
        : [path];
    })
    .slice(0, 100);
}
