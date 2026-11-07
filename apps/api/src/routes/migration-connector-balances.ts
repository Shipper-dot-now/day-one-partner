import {
  applyBalanceUpdate,
  BalanceUpdateApply,
  BalanceUpdatePreview,
  BalanceUpdateResult,
  previewBalanceUpdate,
} from "@dop/migrations/connectors";
import { createRoute, z } from "@hono/zod-openapi";
import type { AppDeps } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import { migrationApp } from "../migrations/http.ts";

const path =
  "/v1/workspaces/{workspaceId}/migrations/connectors/{connectorId}/balance-update";
const params = z.object({
  workspaceId: z.string().min(1),
  connectorId: z.uuid(),
});
const errors = {
  ...workspaceErrors,
  409: errorResponse("The balances can't be updated as they stand"),
};

const previewRoute = createRoute({
  method: "get",
  path,
  summary: "Preview updating an import's opening balances to its current rules",
  description:
    "Works out each imported affiliate's opening balance again with the import's current rules (what's owed now, pending until the source's date, or held for review) and lists what would change. Writes nothing. Affiliates whose balances were released, reversed or paid out are left as they are.",
  request: { params },
  responses: {
    200: {
      description: "What the update would change",
      content: { "application/json": { schema: BalanceUpdatePreview } },
    },
    ...errors,
  },
});

const applyRoute = createRoute({
  method: "post",
  path,
  summary: "Apply a previewed update of an import's opening balances",
  description:
    "Reverses the changed affiliates' imported balances and writes the current rules' ones, as new ledger entries. Refused if anything changed since the preview with this fingerprint.",
  request: {
    params,
    body: {
      required: true,
      content: { "application/json": { schema: BalanceUpdateApply } },
    },
  },
  responses: {
    200: {
      description: "How many affiliates' balances were updated",
      content: { "application/json": { schema: BalanceUpdateResult } },
    },
    ...errors,
  },
});

/** Fixing an import's opening balances in place, without importing again. */
export function balanceUpdateRoutes(deps: AppDeps) {
  return migrationApp(deps, "connectors")
    .openapi(previewRoute, async (c) =>
      c.json(
        await previewBalanceUpdate(deps.db, {
          workspaceId: c.get("workspace").id,
          id: c.req.valid("param").connectorId,
        }),
        200,
      ),
    )
    .openapi(applyRoute, async (c) =>
      c.json(
        await applyBalanceUpdate(
          deps.db,
          {
            workspaceId: c.get("workspace").id,
            userId: c.get("session").user.id,
            id: c.req.valid("param").connectorId,
          },
          c.req.valid("json"),
        ),
        200,
      ),
    );
}
