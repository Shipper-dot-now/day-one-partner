import {
  appendUpload,
  createUpload,
  sealUpload,
  uploadStatus,
} from "@dop/migrations/background";
import type { AppDeps } from "../context.ts";
import { migrationApp } from "../migrations/http.ts";
import {
  appendUploadRoute,
  createUploadRoute,
  getUploadRoute,
  retryUploadRoute,
  sealUploadRoute,
} from "./migration-upload-contracts.ts";

export function migrationUploadRoutes(deps: AppDeps) {
  const app = migrationApp(deps, "uploads");
  return app
    .openapi(createUploadRoute, async (c) =>
      c.json(
        await createUpload(
          deps.db,
          {
            workspaceId: c.get("workspace").id,
            userId: c.get("session").user.id,
          },
          c.req.valid("json"),
        ),
        200,
      ),
    )
    .openapi(appendUploadRoute, async (c) =>
      c.json(
        await appendUpload(
          deps.db,
          {
            workspaceId: c.get("workspace").id,
            id: c.req.valid("param").uploadId,
          },
          c.req.valid("json"),
        ),
        200,
      ),
    )
    .openapi(getUploadRoute, async (c) =>
      c.json(
        await uploadStatus(deps, {
          workspaceId: c.get("workspace").id,
          id: c.req.valid("param").uploadId,
        }),
        200,
      ),
    )
    .openapi(sealUploadRoute, async (c) =>
      c.json(
        await sealUpload(deps, {
          workspaceId: c.get("workspace").id,
          id: c.req.valid("param").uploadId,
        }),
        200,
      ),
    )
    .openapi(retryUploadRoute, async (c) =>
      c.json(
        await sealUpload(
          deps,
          {
            workspaceId: c.get("workspace").id,
            id: c.req.valid("param").uploadId,
          },
          true,
        ),
        200,
      ),
    );
}
