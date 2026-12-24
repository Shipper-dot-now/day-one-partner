import { dataOrThrow } from "@dop/api-client";
import { WEBHOOK_EVENT_TYPES } from "@dop/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { defined } from "./inputs.ts";
import { apiResult, changes, destructive, readOnly } from "./result.ts";
import type { McpContext } from "./setup-tools.ts";

const listPath = "/v1/workspaces/{workspaceId}/webhooks";
const endpointPath = `${listPath}/{endpointId}` as const;

const eventTypes = z
  .array(z.enum(WEBHOOK_EVENT_TYPES))
  .max(WEBHOOK_EVENT_TYPES.length)
  .describe(
    `Events to send: ${WEBHOOK_EVENT_TYPES.join(", ")}. Empty or left out: every event.`,
  );
const url = z
  .string()
  .max(2048)
  .describe(
    "A public https address with a domain name; localhost, .local/.internal hosts and IP addresses are refused.",
  );
const about =
  "Each event is a signed JSON POST (Standard Webhooks: webhook-id, webhook-timestamp and webhook-signature headers) retried for about a day until the endpoint answers 2xx.";

/** Webhook endpoints: where the company's systems hear about its program. */
export function registerWebhookTools(server: McpServer, context: McpContext) {
  registerWebhookReads(server, context);
  registerWebhookWrites(server, context);
  registerSlackTool(server, context);
}

/** A Slack channel is an endpoint of kind slack, managed like the rest. */
function registerSlackTool(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  server.registerTool(
    "add_slack_channel",
    {
      description:
        "Post the program's events to a Slack channel. Needs the channel's incoming webhook address (https://hooks.slack.com/services/…): the owner adds Slack's Incoming Webhooks app to the channel and copies it. Each event becomes a short message with a link to the dashboard. It's listed with the webhooks (kind slack, the address's secret part hidden); test, update and delete it with the webhook tools. Owners and admins only.",
      inputSchema: {
        url: z
          .string()
          .max(2048)
          .describe("The Slack incoming webhook address"),
        description: z
          .string()
          .max(200)
          .optional()
          .describe("Such as the channel's name, #partners"),
        eventTypes: eventTypes.optional(),
      },
      annotations: changes,
    },
    (input) =>
      apiResult(async () => {
        const { endpoint } = await dataOrThrow(
          api.POST(listPath, {
            params: { path: { workspaceId } },
            body: { ...defined(input), kind: "slack" },
          }),
        );
        return endpoint;
      }),
  );
}

function registerWebhookReads(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  server.registerTool(
    "list_webhooks",
    {
      description: `List the workspace's webhook endpoints: address, description, the events each gets (empty means all) and whether it's on. Secrets are never shown here. ${about} Owners and admins only.`,
      inputSchema: {},
      annotations: readOnly,
    },
    () =>
      apiResult(() =>
        dataOrThrow(api.GET(listPath, { params: { path: { workspaceId } } })),
      ),
  );
  server.registerTool(
    "list_webhook_deliveries",
    {
      description:
        "List an endpoint's latest 50 deliveries, newest first: event type, status (pending, delivered or failed), attempts, the last HTTP status and error, when the next try is due, and the body sent. Owners and admins only.",
      inputSchema: { endpointId: z.uuid() },
      annotations: readOnly,
    },
    ({ endpointId }) =>
      apiResult(() =>
        dataOrThrow(
          api.GET(`${endpointPath}/deliveries`, {
            params: { path: { workspaceId, endpointId } },
          }),
        ),
      ),
  );
}

function registerWebhookWrites(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  const path = (endpointId: string) => ({
    params: { path: { workspaceId, endpointId } },
  });
  server.registerTool(
    "create_webhook",
    {
      description: `Add a webhook endpoint. Returns it with its signing secret (whsec_…), shown this once: give it to the owner to store in their receiver, never in a chat log or a committed file. ${about} Owners and admins only.`,
      inputSchema: {
        url,
        description: z.string().max(200).optional(),
        eventTypes: eventTypes.optional(),
      },
      annotations: changes,
    },
    (input) =>
      apiResult(() =>
        dataOrThrow(
          api.POST(listPath, {
            params: { path: { workspaceId } },
            body: defined(input),
          }),
        ),
      ),
  );
  server.registerTool(
    "update_webhook",
    {
      description:
        "Change an endpoint's address, description, events or whether it's on (enabled false stops sending, including pending retries). Fields left out stay as they are. Owners and admins only.",
      inputSchema: {
        endpointId: z.uuid(),
        url: url.optional(),
        description: z.string().max(200).nullable().optional(),
        eventTypes: eventTypes.optional(),
        enabled: z.boolean().optional(),
      },
      annotations: changes,
    },
    ({ endpointId, ...fields }) =>
      apiResult(() =>
        dataOrThrow(
          api.PATCH(endpointPath, {
            ...path(endpointId),
            body: defined(fields),
          }),
        ),
      ),
  );
  server.registerTool(
    "delete_webhook",
    {
      description:
        "Delete an endpoint and its delivery log; nothing more is sent to it. Ask the owner first. Owners and admins only.",
      inputSchema: { endpointId: z.uuid() },
      annotations: destructive,
    },
    ({ endpointId }) =>
      apiResult(async () => {
        await dataOrThrow(api.DELETE(endpointPath, path(endpointId)));
        return { endpointId, deleted: true };
      }),
  );
  server.registerTool(
    "send_test_webhook",
    {
      description:
        "Queue a webhook.test event to one endpoint (even a disabled one) so the owner can check their receiver; it's sent within moments. Returns the delivery; list_webhook_deliveries shows how it went. Owners and admins only.",
      inputSchema: { endpointId: z.uuid() },
      annotations: changes,
    },
    ({ endpointId }) =>
      apiResult(() =>
        dataOrThrow(api.POST(`${endpointPath}/test`, path(endpointId))),
      ),
  );
}
