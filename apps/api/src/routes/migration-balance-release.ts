import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import { MigrationConflict } from "../migrations/records.ts";
import { releaseImportedBalance } from "../migrations/release.ts";

export function migrationBalanceReleaseRoutes({ db }: AppDeps) {
  const route = createRoute({
    method: "post",
    path: "/v1/workspaces/{workspaceId}/migrations/balances/{recordId}/release",
    summary:
      "Release a reconciled held opening balance with append-only ledger entries",
    middleware: [requireWorkspace(db, ["owner", "admin"])] as const,
    request: {
      params: z.object({ workspaceId: z.string().min(1), recordId: z.uuid() }),
      body: {
        required: true,
        content: {
          "application/json": {
            schema: z.object({
              reason: z.string().trim().min(1).max(500),
              confirmPayable: z.literal(true),
            }),
          },
        },
      },
    },
    responses: {
      200: {
        description: "Balance released; retries return the same entry",
        content: {
          "application/json": {
            schema: z
              .object({ entryId: z.uuid() })
              .openapi("MigrationBalanceRelease"),
          },
        },
      },
      ...workspaceErrors,
      409: errorResponse("Opening balance cannot be released"),
    },
  });
  return new OpenAPIHono<AppEnv>().openapi(route, async (c) => {
    try {
      return c.json(
        await releaseImportedBalance(db, {
          workspaceId: c.get("workspace").id,
          recordId: c.req.valid("param").recordId,
          userId: c.get("session").user.id,
          reason: c.req.valid("json").reason,
        }),
        200,
      );
    } catch (error) {
      if (error instanceof MigrationConflict)
        return c.json(
          { error: "release_conflict", problems: [error.message] },
          409,
        );
      throw error;
    }
  });
}
