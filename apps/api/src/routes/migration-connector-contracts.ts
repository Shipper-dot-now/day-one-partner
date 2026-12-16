import {
  ConnectorCreate,
  ConnectorList,
  ConnectorProgramMapping,
  ConnectorRefresh,
  ConnectorSourceStopped,
  ConnectorStatus,
  ConnectorSwitch,
  ConnectorTellAffiliates,
  ConnectorTerms,
  ConnectorVisibility,
} from "@dop/migrations/connectors";
import { createRoute, z } from "@hono/zod-openapi";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";

const base = "/v1/workspaces/{workspaceId}/migrations/connectors";
const params = z.object({
  workspaceId: z.string().min(1),
  connectorId: z.uuid(),
});
const errors = {
  ...workspaceErrors,
  409: errorResponse("Source migration needs attention"),
  413: errorResponse("Request too large"),
  500: errorResponse("Source migration unavailable"),
};
const response = {
  description: "Source migration progress",
  content: { "application/json": { schema: ConnectorStatus } },
};
export const createConnectorRoute = createRoute({
  method: "post",
  path: base,
  summary: "Connect a source API and discover migration data",
  request: {
    params: params.omit({ connectorId: true }),
    body: {
      required: true,
      content: { "application/json": { schema: ConnectorCreate } },
    },
  },
  responses: { 202: response, ...errors },
});
export const listConnectorRoute = createRoute({
  method: "get",
  path: base,
  summary: "List source migrations",
  request: {
    params: params.omit({ connectorId: true }),
    query: z.object({ includeDismissed: z.enum(["true", "false"]).optional() }),
  },
  responses: {
    200: {
      description: "Source migrations",
      content: { "application/json": { schema: ConnectorList } },
    },
    ...errors,
  },
});
export const getConnectorRoute = createRoute({
  method: "get",
  path: `${base}/{connectorId}`,
  summary: "Read a source migration summary",
  request: { params },
  responses: { 200: response, ...errors },
});
export const switchConnectorRoute = createRoute({
  method: "post",
  path: `${base}/{connectorId}/switch`,
  summary: "Approve a source migration and set its cutover",
  request: {
    params,
    body: {
      required: true,
      content: { "application/json": { schema: ConnectorSwitch } },
    },
  },
  responses: { 202: response, ...errors },
});
export const retryConnectorRoute = createRoute({
  method: "post",
  path: `${base}/{connectorId}/retry`,
  summary: "Resume a source migration",
  request: { params },
  responses: { 202: response, ...errors },
});
export const restartConnectorRoute = createRoute({
  method: "post",
  path: `${base}/{connectorId}/restart`,
  summary: "Start a source migration over before the switch",
  request: { params },
  responses: { 202: response, ...errors },
});
export const refreshConnectorRoute = createRoute({
  method: "post",
  path: `${base}/{connectorId}/refresh`,
  summary: "Read the source again after the switch",
  description:
    "For an import that has finished its switch, while the old tool still runs. Reads the account again with today's rules and stops at ready: review the totals, then apply them with the switch action. The cutover stays as it was. Affiliates and customers new at the source come in, and balances held back for reconciliation are tried again; balances already imported change only through the balance update.",
  request: {
    params,
    body: {
      required: true,
      content: { "application/json": { schema: ConnectorRefresh } },
    },
  },
  responses: { 202: response, ...errors },
});
export const deleteConnectorRoute = createRoute({
  method: "delete",
  path: `${base}/{connectorId}`,
  summary: "Delete a source migration before the switch",
  request: { params },
  responses: { 204: { description: "Deleted" }, ...errors },
});
export const sourceStoppedConnectorRoute = createRoute({
  method: "post",
  path: `${base}/{connectorId}/source-stopped`,
  summary: "Confirm source commissions and payouts are off",
  request: {
    params,
    body: {
      required: true,
      content: { "application/json": { schema: ConnectorSourceStopped } },
    },
  },
  responses: { 200: response, ...errors },
});
export const tellAffiliatesConnectorRoute = createRoute({
  method: "post",
  path: `${base}/{connectorId}/tell-affiliates`,
  summary: "Email the import's affiliates their new dashboard link",
  description:
    "Once the import has finished, emails each approved affiliate it brought in, once, from the company: the program has moved here, their links keep working, and where their dashboard is. Sent once per source account.",
  request: {
    params,
    body: {
      required: true,
      content: { "application/json": { schema: ConnectorTellAffiliates } },
    },
  },
  responses: { 200: response, ...errors },
});
export const mapConnectorRoute = createRoute({
  method: "post",
  path: `${base}/{connectorId}/programs`,
  summary: "Confirm matching destination reward terms",
  description:
    "Before the switch, or after it for a campaign the switch held back. Then its saved affiliates, customers and unpaid commissions come across without reading the source again, until the source's payouts are confirmed off.",
  request: {
    params,
    body: {
      required: true,
      content: { "application/json": { schema: ConnectorProgramMapping } },
    },
  },
  responses: { 200: response, ...errors },
});
export const dismissConnectorRoute = createRoute({
  method: "post",
  path: `${base}/{connectorId}/dismiss`,
  summary: "Hide or restore a stopped source migration",
  request: {
    params,
    body: {
      required: true,
      content: { "application/json": { schema: ConnectorVisibility } },
    },
  },
  responses: { 200: response, ...errors },
});
export const termsConnectorRoute = createRoute({
  method: "post",
  path: `${base}/{connectorId}/terms`,
  summary: "Confirm a source attribution setting unavailable through its API",
  request: {
    params,
    body: {
      required: true,
      content: { "application/json": { schema: ConnectorTerms } },
    },
  },
  responses: { 200: response, ...errors },
});
