import { createRoute, z } from "@hono/zod-openapi";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import {
  AiConnectRequest,
  AiModelList,
  AiModelsRequest,
  AiProvider,
  AiProviderList,
} from "../migrations/ai-provider-json.ts";

const params = z.object({ workspaceId: z.string().min(1) });
const providerParams = params.extend({ provider: AiProvider });
const path = "/v1/workspaces/{workspaceId}/migrations/ai/providers";
const responses = {
  200: {
    description: "Connections without credentials",
    content: { "application/json": { schema: AiProviderList } },
  },
  ...workspaceErrors,
  502: errorResponse("AI provider request failed"),
};
export const listAiRoute = createRoute({
  method: "get",
  path,
  summary: "Workspace AI connections",
  request: { params },
  responses,
});
export const connectAiRoute = createRoute({
  method: "post",
  path,
  summary: "Verify and save a workspace AI key",
  request: {
    params,
    body: {
      required: true,
      content: { "application/json": { schema: AiConnectRequest } },
    },
  },
  responses,
});
export const defaultAiRoute = createRoute({
  method: "put",
  path: `${path}/{provider}`,
  summary: "Choose the workspace's default AI provider",
  request: { params: providerParams },
  responses,
});
export const disconnectAiRoute = createRoute({
  method: "delete",
  path: `${path}/{provider}`,
  summary: "Disconnect a workspace AI key",
  request: { params: providerParams },
  responses,
});
export const modelsAiRoute = createRoute({
  method: "post",
  path: "/v1/workspaces/{workspaceId}/migrations/ai/models",
  summary: "List models using a saved or request-only key",
  request: {
    params,
    body: {
      required: true,
      content: { "application/json": { schema: AiModelsRequest } },
    },
  },
  responses: {
    ...responses,
    200: {
      description: "Available models for review",
      content: { "application/json": { schema: AiModelList } },
    },
  },
});
