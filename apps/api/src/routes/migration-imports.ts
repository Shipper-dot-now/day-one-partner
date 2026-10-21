import {
  approveImport,
  createImport,
  importStatus,
  listImports,
  retryImport,
  setImportVisibility,
} from "@dop/migrations/background";
import type { AppDeps } from "../context.ts";
import { migrationApp } from "../migrations/http.ts";
import {
  approveImportRoute,
  createImportRoute,
  getImportRoute,
  importVisibilityRoute,
  listImportRoute,
  retryImportRoute,
} from "./migration-import-contracts.ts";

export function migrationImportRoutes(deps: AppDeps) {
  const app = migrationApp(deps, "imports");
  return app
    .openapi(createImportRoute, async (c) =>
      c.json(
        await createImport(
          deps,
          {
            workspaceId: c.get("workspace").id,
            userId: c.get("session").user.id,
          },
          c.req.valid("json"),
        ),
        202,
      ),
    )
    .openapi(getImportRoute, async (c) =>
      c.json(
        await importStatus(deps, {
          workspaceId: c.get("workspace").id,
          id: c.req.valid("param").importId,
        }),
        200,
      ),
    )
    .openapi(listImportRoute, async (c) =>
      c.json(
        await listImports(
          deps,
          c.get("workspace").id,
          c.req.valid("query").includeDismissed === "true",
        ),
        200,
      ),
    )
    .openapi(approveImportRoute, async (c) =>
      c.json(
        await approveImport(
          deps,
          {
            workspaceId: c.get("workspace").id,
            userId: c.get("session").user.id,
            id: c.req.valid("param").importId,
          },
          c.req.valid("json").fingerprint,
        ),
        202,
      ),
    )
    .openapi(retryImportRoute, async (c) =>
      c.json(
        await retryImport(deps, {
          workspaceId: c.get("workspace").id,
          userId: c.get("session").user.id,
          id: c.req.valid("param").importId,
        }),
        202,
      ),
    )
    .openapi(importVisibilityRoute, async (c) =>
      c.json(
        await setImportVisibility(
          deps.db,
          {
            workspaceId: c.get("workspace").id,
            id: c.req.valid("param").importId,
          },
          c.req.valid("json").dismissed,
        ),
        200,
      ),
    );
}
