import {
  CustomerList,
  CustomerStatus,
} from "@dop/migrations/customer-contracts";
import {
  customerRecord,
  customerStatus,
  listCustomers,
} from "@dop/migrations/customer-status";
import { createRoute, z } from "@hono/zod-openapi";
import type { AppDeps } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import { migrationApp } from "../migrations/http.ts";

const base = "/v1/workspaces/{workspaceId}/migrations/customers";
const params = z.object({ workspaceId: z.string().min(1) });
const errors = {
  ...workspaceErrors,
  409: errorResponse("Customer import conflict"),
  500: errorResponse("Customer imports unavailable"),
};
const list = createRoute({
  method: "get",
  path: base,
  summary: "Imported customer records and outstanding review counts",
  request: { params, query: z.object({ cursor: z.uuid().optional() }) },
  responses: {
    200: {
      description: "Imported customers",
      content: { "application/json": { schema: CustomerList } },
    },
    ...errors,
  },
});
const detail = createRoute({
  method: "get",
  path: `${base}/{customerId}`,
  summary: "An imported customer and its activation requirements",
  request: { params: params.extend({ customerId: z.uuid() }) },
  responses: {
    200: {
      description: "Imported customer",
      content: { "application/json": { schema: CustomerStatus } },
    },
    ...errors,
  },
});
export function migrationCustomerRoutes(deps: AppDeps) {
  const app = migrationApp(deps, "customers");
  app.openapi(list, async (c) =>
    c.json(
      await listCustomers(
        deps.db,
        c.req.valid("param").workspaceId,
        c.req.valid("query").cursor,
      ),
      200,
    ),
  );
  app.openapi(detail, async (c) => {
    const { workspaceId, customerId } = c.req.valid("param");
    const { row, duration, affiliateStatus } = await customerRecord(
      deps.db,
      workspaceId,
      customerId,
    );
    return c.json(
      customerStatus(row, duration, affiliateStatus === "approved"),
      200,
    );
  });
  return app;
}
