import {
  ImportApproval,
  ImportCreate,
  ImportList,
  ImportStatus,
  ImportVisibility,
} from "@dop/migrations/background";
import { createRoute, z } from "@hono/zod-openapi";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";

const base = "/v1/workspaces/{workspaceId}/migrations/imports";
const params = z.object({ workspaceId: z.string().min(1), importId: z.uuid() });
const errors = {
  ...workspaceErrors,
  409: errorResponse("Import conflict"),
  413: errorResponse("Import configuration too large"),
  500: errorResponse("Background import unavailable"),
};
const response = {
  description: "Durable background import progress",
  content: { "application/json": { schema: ImportStatus } },
};
export const createImportRoute = createRoute({
  method: "post",
  path: base,
  summary: "Queue a full export preview in the worker",
  request: {
    params: params.omit({ importId: true }),
    body: {
      required: true,
      content: { "application/json": { schema: ImportCreate } },
    },
  },
  responses: { 202: response, ...errors },
});
export const getImportRoute = createRoute({
  method: "get",
  path: `${base}/{importId}`,
  summary: "Check background import progress",
  request: { params },
  responses: { 200: response, ...errors },
});
export const listImportRoute = createRoute({
  method: "get",
  path: base,
  summary: "Recent background imports, including unfinished work",
  request: {
    params: params.omit({ importId: true }),
    query: z.object({ includeDismissed: z.enum(["true", "false"]).optional() }),
  },
  responses: {
    200: {
      description: "Recent background imports",
      content: { "application/json": { schema: ImportList } },
    },
    ...errors,
  },
});
export const approveImportRoute = createRoute({
  method: "post",
  path: `${base}/{importId}/approve`,
  summary: "Approve the exact prepared import and queue its first batch",
  request: {
    params,
    body: {
      required: true,
      content: { "application/json": { schema: ImportApproval } },
    },
  },
  responses: { 202: response, ...errors },
});
export const retryImportRoute = createRoute({
  method: "post",
  path: `${base}/{importId}/retry`,
  summary: "Resume a failed import from its last saved batch",
  request: { params },
  responses: { 202: response, ...errors },
});
export const importVisibilityRoute = createRoute({
  method: "post",
  path: `${base}/{importId}/dismiss`,
  summary: "Hide or restore a failed or completed background import",
  request: {
    params,
    body: {
      required: true,
      content: { "application/json": { schema: ImportVisibility } },
    },
  },
  responses: { 200: response, ...errors },
});
