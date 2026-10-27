import {
  MigrationConflict,
  MigrationNotFound,
} from "@dop/migrations/background";
import { OpenAPIHono } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, WorkspaceEnv } from "../context.ts";

export function migrationApp(
  deps: AppDeps,
  kind: "uploads" | "imports" | "customers" | "connectors",
) {
  const app = new OpenAPIHono<WorkspaceEnv>();
  const path = `/v1/workspaces/:workspaceId/migrations/${kind}`;
  const guard = requireWorkspace(deps.db, ["owner", "admin"]);
  app.use(path, guard);
  app.use(`${path}/*`, guard);
  app.use(path, bodyLimit({ maxSize: kind === "uploads" ? 10_000 : 50_000 }));
  app.use(
    `${path}/*`,
    bodyLimit({ maxSize: kind === "uploads" ? 100_000 : 10_000 }),
  );
  app.onError((error, c) => {
    if (error instanceof HTTPException && error.status === 413)
      return c.json(
        {
          error: "payload_too_large",
          problems: [
            "This request is too large. Send exports through file parts of at most 64 KiB, and import settings with upload IDs only.",
          ],
        },
        413,
      );
    if (error instanceof MigrationNotFound)
      return c.json(
        { error: "migration_not_found", problems: [error.message] },
        404,
      );
    if (error instanceof MigrationConflict)
      return c.json(
        { error: "migration_conflict", problems: [error.message] },
        409,
      );
    deps.logger.error(
      { operation: kind },
      "Background migration request failed",
    );
    return c.json(
      {
        error: "migration_unavailable",
        problems: ["Could not complete this request. Retry the request."],
      },
      500,
    );
  });
  return app;
}
