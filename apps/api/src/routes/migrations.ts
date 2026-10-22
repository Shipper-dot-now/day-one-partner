import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import { MigrationInput, MigrationSummary } from "../migrations/json.ts";
import { fingerprint, MigrationConflict } from "../migrations/records.ts";
import { runMigration } from "../migrations/run.ts";

const Params = z.object({ workspaceId: z.string().min(1) });
const Request = z
  .object({
    data: MigrationInput,
    preview: z.boolean(),
    fingerprint: z.string().optional(),
  })
  .openapi("MigrationRequest");
export function migrationRoutes({ db }: AppDeps) {
  const app = new OpenAPIHono<AppEnv>();
  app.use(
    "/v1/workspaces/:workspaceId/migrations",
    bodyLimit({ maxSize: 2_000_000 }),
  );
  const route = createRoute({
    method: "post",
    path: "/v1/workspaces/{workspaceId}/migrations",
    summary: "Preview or atomically import competitor data",
    middleware: [requireWorkspace(db, ["owner", "admin"])] as const,
    request: {
      params: Params,
      body: {
        required: true,
        content: { "application/json": { schema: Request } },
      },
    },
    responses: {
      200: {
        description: "Import summary; preview rolls back every write",
        content: { "application/json": { schema: MigrationSummary } },
      },
      ...workspaceErrors,
      409: errorResponse("Import conflict or stale preview"),
      413: errorResponse("Import is too large"),
    },
  });
  return app.openapi(route, async (c) => {
    const { data, preview, fingerprint: expected } = c.req.valid("json");
    if (!preview && expected !== fingerprint(data))
      return c.json(
        {
          error: "preview_required",
          problems: ["Preview these exact records before importing."],
        },
        409,
      );
    try {
      return c.json(
        await runMigration(db, {
          input: data,
          workspaceId: c.get("workspace").id,
          userId: c.get("session").user.id,
          preview,
        }),
        200,
      );
    } catch (error) {
      if (error instanceof MigrationConflict)
        return c.json(
          { error: "migration_conflict", problems: [error.message] },
          409,
        );
      throw error;
    }
  });
}
