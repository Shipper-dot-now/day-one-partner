import { slackUrlProblems, webhookUrlProblems } from "@dop/core";
import { OpenAPIHono, type z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import {
  deliveryToJson,
  descriptionOf,
  endpointToJson,
  type WebhookEndpointChangesJson,
} from "../webhooks/json.ts";
import {
  createEndpoint,
  deleteEndpoint,
  type EndpointFields,
  type EndpointKind,
  findEndpoint,
  listDeliveries,
  listEndpoints,
  MAX_ENDPOINTS_PER_WORKSPACE,
  rollSecret,
  sendTestEvent,
  updateEndpoint,
} from "../webhooks/store.ts";
import { webhookContracts } from "./webhook-contracts.ts";

const notFound = { error: "webhook_endpoint_not_found" } as const;
const unique = <T>(values: T[]) => [...new Set(values)];

/** The URL's problems as a 422 body, or null when it's fine. */
function urlRefusal(url: string | undefined, kind: EndpointKind) {
  if (url === undefined) return null;
  const problems =
    kind === "slack" ? slackUrlProblems(url) : webhookUrlProblems(url);
  return problems.length ? { error: "invalid_url", problems } : null;
}

/** Only the fields a PATCH sent, as the stored columns. */
function changesOf(
  body: z.infer<typeof WebhookEndpointChangesJson>,
): Partial<EndpointFields> {
  const changes: Partial<EndpointFields> = {};
  if (body.url !== undefined) changes.url = body.url;
  if (body.description !== undefined)
    changes.description = descriptionOf(body.description);
  if (body.eventTypes !== undefined)
    changes.eventTypes = unique(body.eventTypes);
  if (body.enabled !== undefined) changes.enabled = body.enabled;
  return changes;
}

/**
 * A workspace's webhook endpoints: where its events are sent, signed with
 * each endpoint's secret (see docs/webhooks.md). Owners and admins only;
 * API keys and agents may manage them too, acting with their member's role.
 */
export function webhookRoutes(deps: AppDeps) {
  const { db, cipher, logger } = deps;
  const routes = webhookContracts(requireWorkspace(db, ["owner", "admin"]));
  const scopeOf = (workspaceId: string, endpointId: string) => ({
    workspaceId,
    endpointId,
  });

  return new OpenAPIHono<AppEnv>()
    .openapi(routes.list, async (c) => {
      const endpoints = await listEndpoints(db, c.get("workspace").id);
      return c.json({ endpoints: endpoints.map(endpointToJson) }, 200);
    })
    .openapi(routes.create, async (c) => {
      const body = c.req.valid("json");
      const kind = body.kind ?? "webhook";
      const refusal = urlRefusal(body.url, kind);
      if (refusal) return c.json(refusal, 422);
      const workspaceId = c.get("workspace").id;
      const created = await createEndpoint(
        { db, cipher },
        {
          workspaceId,
          userId: c.get("session").user.id,
          url: body.url,
          kind,
          description: descriptionOf(body.description),
          eventTypes: unique(body.eventTypes ?? []),
          enabled: body.enabled ?? true,
        },
      );
      if (!created) {
        return c.json(
          {
            error: "too_many_webhook_endpoints",
            problems: [
              `A workspace can have ${MAX_ENDPOINTS_PER_WORKSPACE} webhook endpoints. Delete one you no longer use.`,
            ],
          },
          409,
        );
      }
      const endpointId = created.endpoint.id;
      logger.info({ workspaceId, endpointId }, "webhook endpoint created");
      return c.json(
        { endpoint: endpointToJson(created.endpoint), secret: created.secret },
        201,
      );
    })
    .openapi(routes.get, async (c) => {
      const { workspaceId, endpointId } = c.req.valid("param");
      const endpoint = await findEndpoint(db, scopeOf(workspaceId, endpointId));
      if (!endpoint) return c.json(notFound, 404);
      return c.json(endpointToJson(endpoint), 200);
    })
    .openapi(routes.update, async (c) => {
      const { workspaceId, endpointId } = c.req.valid("param");
      const body = c.req.valid("json");
      const scope = scopeOf(workspaceId, endpointId);
      const current = await findEndpoint(db, scope);
      if (!current) return c.json(notFound, 404);
      const refusal = urlRefusal(body.url, current.kind);
      if (refusal) return c.json(refusal, 422);
      const endpoint = await updateEndpoint(db, scope, changesOf(body));
      if (!endpoint) return c.json(notFound, 404);
      return c.json(endpointToJson(endpoint), 200);
    })
    .openapi(routes.remove, async (c) => {
      const { workspaceId, endpointId } = c.req.valid("param");
      if (!(await deleteEndpoint(db, scopeOf(workspaceId, endpointId))))
        return c.json(notFound, 404);
      logger.info({ workspaceId, endpointId }, "webhook endpoint deleted");
      return c.body(null, 204);
    })
    .openapi(routes.roll, async (c) => {
      const { workspaceId, endpointId } = c.req.valid("param");
      const secret = await rollSecret(
        { db, cipher },
        scopeOf(workspaceId, endpointId),
      );
      if (!secret) return c.json(notFound, 404);
      logger.info({ workspaceId, endpointId }, "webhook secret rolled");
      return c.json({ secret }, 200);
    })
    .openapi(routes.deliveries, async (c) => {
      const { workspaceId, endpointId } = c.req.valid("param");
      const scope = scopeOf(workspaceId, endpointId);
      if (!(await findEndpoint(db, scope))) return c.json(notFound, 404);
      const deliveries = await listDeliveries(db, scope);
      return c.json({ deliveries: deliveries.map(deliveryToJson) }, 200);
    })
    .openapi(routes.test, async (c) => {
      const { workspaceId, endpointId } = c.req.valid("param");
      const delivery = await sendTestEvent(
        { db, boss: deps.boss, livemode: deps.stripe.livemode },
        scopeOf(workspaceId, endpointId),
      );
      if (!delivery) return c.json(notFound, 404);
      return c.json(deliveryToJson(delivery), 202);
    });
}
