import { createRoute, z } from "@hono/zod-openapi";
import type { requireWorkspace } from "../auth/middleware.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import {
  CreatedWebhookEndpointJson,
  NewWebhookEndpointJson,
  WebhookDeliveryJson,
  WebhookEndpointChangesJson,
  WebhookEndpointJson,
  WebhookSecretJson,
} from "../webhooks/json.ts";

const Params = z.object({ workspaceId: z.string().min(1) });
const EndpointParams = Params.extend({ endpointId: z.uuid() });
const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});
const path = "/v1/workspaces/{workspaceId}/webhooks";
const endpointPath = `${path}/{endpointId}`;
const notFound = errorResponse("No such webhook endpoint");
const badUrl = errorResponse(
  "The address isn't a public https URL with a domain name",
);

/** The webhook routes' contracts; only owners and admins manage them. */
export function webhookContracts(
  managers: ReturnType<typeof requireWorkspace>,
) {
  const list = createRoute({
    method: "get",
    path,
    summary: "The workspace's webhook endpoints",
    middleware: [managers] as const,
    request: { params: Params },
    responses: {
      200: {
        description: "Endpoints, newest first; never their secrets",
        content: json(z.object({ endpoints: z.array(WebhookEndpointJson) })),
      },
      ...workspaceErrors,
    },
  });
  const create = createRoute({
    method: "post",
    path,
    summary: "Add an endpoint that gets signed events",
    middleware: [managers] as const,
    request: {
      params: Params,
      body: { required: true, content: json(NewWebhookEndpointJson) },
    },
    responses: {
      201: {
        description: "The endpoint, and its signing secret shown this once",
        content: json(CreatedWebhookEndpointJson),
      },
      ...workspaceErrors,
      409: errorResponse("The workspace has the most endpoints allowed"),
      422: badUrl,
    },
  });
  const get = createRoute({
    method: "get",
    path: endpointPath,
    summary: "One webhook endpoint",
    middleware: [managers] as const,
    request: { params: EndpointParams },
    responses: {
      200: { description: "The endpoint", content: json(WebhookEndpointJson) },
      ...workspaceErrors,
      404: notFound,
    },
  });
  const update = createRoute({
    method: "patch",
    path: endpointPath,
    summary: "Change an endpoint's address, description, events or switch",
    middleware: [managers] as const,
    request: {
      params: EndpointParams,
      body: { required: true, content: json(WebhookEndpointChangesJson) },
    },
    responses: {
      200: { description: "The endpoint", content: json(WebhookEndpointJson) },
      ...workspaceErrors,
      404: notFound,
      422: badUrl,
    },
  });
  const remove = createRoute({
    method: "delete",
    path: endpointPath,
    summary: "Delete an endpoint and its delivery log",
    middleware: [managers] as const,
    request: { params: EndpointParams },
    responses: {
      204: { description: "Deleted; nothing more is sent to it" },
      ...workspaceErrors,
      404: notFound,
    },
  });
  return { list, create, get, update, remove, ...actionContracts(managers) };
}

function actionContracts(managers: ReturnType<typeof requireWorkspace>) {
  const roll = createRoute({
    method: "post",
    path: `${endpointPath}/secret`,
    summary: "Replace an endpoint's signing secret",
    middleware: [managers] as const,
    request: { params: EndpointParams },
    responses: {
      200: {
        description: "The new secret, shown this once; the old one stops now",
        content: json(WebhookSecretJson),
      },
      ...workspaceErrors,
      404: notFound,
    },
  });
  const deliveries = createRoute({
    method: "get",
    path: `${endpointPath}/deliveries`,
    summary: "An endpoint's latest 50 deliveries",
    middleware: [managers] as const,
    request: { params: EndpointParams },
    responses: {
      200: {
        description: "Deliveries, newest first",
        content: json(z.object({ deliveries: z.array(WebhookDeliveryJson) })),
      },
      ...workspaceErrors,
      404: notFound,
    },
  });
  const test = createRoute({
    method: "post",
    path: `${endpointPath}/test`,
    summary: "Send a webhook.test event to an endpoint",
    middleware: [managers] as const,
    request: { params: EndpointParams },
    responses: {
      202: {
        description: "Queued; it's sent in a moment",
        content: json(WebhookDeliveryJson),
      },
      ...workspaceErrors,
      404: notFound,
    },
  });
  return { roll, deliveries, test };
}
