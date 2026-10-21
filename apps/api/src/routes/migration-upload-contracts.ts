import {
  UploadCreate,
  UploadPart,
  UploadStatus,
} from "@dop/migrations/background";
import { createRoute, z } from "@hono/zod-openapi";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";

const base = "/v1/workspaces/{workspaceId}/migrations/uploads";
const params = z.object({ workspaceId: z.string().min(1), uploadId: z.uuid() });
const responses = {
  200: {
    description: "Stored upload status",
    content: { "application/json": { schema: UploadStatus } },
  },
  ...workspaceErrors,
  409: errorResponse("Upload conflict"),
  413: errorResponse("Upload part too large"),
  500: errorResponse("Upload unavailable"),
};
export const createUploadRoute = createRoute({
  method: "post",
  path: base,
  summary: "Start a chunked migration export upload",
  request: {
    params: params.omit({ uploadId: true }),
    body: {
      required: true,
      content: { "application/json": { schema: UploadCreate } },
    },
  },
  responses,
});
export const appendUploadRoute = createRoute({
  method: "post",
  path: `${base}/{uploadId}/parts`,
  summary: "Append a retry-safe export upload part",
  request: {
    params,
    body: {
      required: true,
      content: { "application/json": { schema: UploadPart } },
    },
  },
  responses,
});
export const getUploadRoute = createRoute({
  method: "get",
  path: `${base}/{uploadId}`,
  summary: "Check export upload and background inspection progress",
  request: { params },
  responses,
});
export const sealUploadRoute = createRoute({
  method: "post",
  path: `${base}/{uploadId}/complete`,
  summary: "Finish upload and queue export inspection",
  request: { params },
  responses,
});
export const retryUploadRoute = createRoute({
  method: "post",
  path: `${base}/{uploadId}/retry`,
  summary: "Retry inspection of a stored export",
  request: { params },
  responses,
});
