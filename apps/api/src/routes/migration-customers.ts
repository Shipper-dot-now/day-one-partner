import { activateCustomer } from "@dop/migrations/customer-activation";
import {
  CustomerActivation,
  CustomerList,
  CustomerReview,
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
import { reviewCustomer } from "../migrations/customer-review.ts";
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
const review = createRoute({
  method: "post",
  path: `${base}/{customerId}/review`,
  summary: "Verify a reviewed billing crosswalk, referrer and history",
  request: {
    params: params.extend({ customerId: z.uuid() }),
    body: {
      required: true,
      content: { "application/json": { schema: CustomerReview } },
    },
  },
  responses: {
    200: {
      description: "Reviewed customer",
      content: { "application/json": { schema: CustomerStatus } },
    },
    ...errors,
  },
});
const activate = createRoute({
  method: "post",
  path: `${base}/{customerId}/activate`,
  summary: "Approve customer attribution and queue Stripe catch-up",
  request: {
    params: params.extend({ customerId: z.uuid() }),
    body: {
      required: true,
      content: { "application/json": { schema: CustomerActivation } },
    },
  },
  responses: {
    202: {
      description: "Customer activation queued",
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
  app.openapi(review, async (c) =>
    c.json(
      await reviewCustomer(deps, {
        ...c.req.valid("param"),
        userId: c.get("session").user.id,
        review: c.req.valid("json"),
      }),
      200,
    ),
  );
  app.openapi(activate, async (c) => {
    const { workspaceId, customerId } = c.req.valid("param");
    await activateCustomer(deps, {
      workspaceId,
      customerId,
      userId: c.get("session").user.id,
      ...c.req.valid("json"),
    });
    const updated = await customerRecord(deps.db, workspaceId, customerId);
    return c.json(
      customerStatus(
        updated.row,
        updated.duration,
        updated.affiliateStatus === "approved",
      ),
      202,
    );
  });
  return app;
}
