import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import { migrationHistory } from "../migrations/history.ts";
import { MigrationConflict } from "../migrations/records.ts";
import { reverseImportedBalance } from "../migrations/reverse.ts";

const Params = z.object({ workspaceId: z.string().min(1) });
const History = z
  .object({
    runs: z.array(
      z.object({ id: z.uuid(), source: z.string(), createdAt: z.string() }),
    ),
    balances: z.array(
      z.object({
        recordId: z.uuid(),
        externalId: z.string(),
        livemode: z.boolean(),
        source: z.string(),
        sourceAccount: z.string(),
        amount: z.string(),
        currency: z.string(),
        reversed: z.boolean(),
        held: z.boolean(),
      }),
    ),
    links: z.array(z.object({ original: z.string(), destination: z.string() })),
  })
  .openapi("MigrationHistory");
export function migrationHistoryRoutes({ db }: AppDeps) {
  const app = new OpenAPIHono<AppEnv>();
  const managers = requireWorkspace(db, ["owner", "admin"]);
  const history = createRoute({
    method: "get",
    path: "/v1/workspaces/{workspaceId}/migrations",
    summary: "Recent imports, opening balances and legacy link destinations",
    middleware: [managers] as const,
    request: { params: Params },
    responses: {
      200: {
        description: "Up to 500 imported records; newest first",
        content: { "application/json": { schema: History } },
      },
      ...workspaceErrors,
    },
  });
  const reverse = createRoute({
    method: "post",
    path: "/v1/workspaces/{workspaceId}/migrations/balances/{recordId}/reverse",
    summary: "Reverse an imported opening balance with a new ledger entry",
    middleware: [managers] as const,
    request: {
      params: Params.extend({ recordId: z.uuid() }),
      body: {
        required: true,
        content: {
          "application/json": {
            schema: z.object({ reason: z.string().trim().min(1).max(500) }),
          },
        },
      },
    },
    responses: {
      200: {
        description:
          "Existing entries preserved; retries return the same reversal",
        content: {
          "application/json": {
            schema: z
              .object({ entryId: z.uuid() })
              .openapi("MigrationReversal"),
          },
        },
      },
      ...workspaceErrors,
      409: errorResponse("Opening balance not found"),
    },
  });
  return app
    .openapi(history, async (c) =>
      c.json(await migrationHistory(db, c.get("workspace").id), 200),
    )
    .openapi(reverse, async (c) => {
      try {
        return c.json(
          await reverseImportedBalance(db, {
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
            { error: "reversal_conflict", problems: [error.message] },
            409,
          );
        throw error;
      }
    });
}
