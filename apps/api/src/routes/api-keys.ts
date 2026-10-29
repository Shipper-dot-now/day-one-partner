import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  type ApiKeySummary,
  createApiKey,
  listApiKeys,
  MAX_KEYS_PER_WORKSPACE,
  revokeApiKey,
} from "../api-keys/keys.ts";
import { browserOnly } from "../auth/bearer.ts";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";

const Params = z.object({ workspaceId: z.string().min(1) });
const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});

const ApiKeyJson = z
  .object({
    id: z.uuid(),
    name: z.string(),
    /** The key's first characters, to tell keys apart; never the key. */
    start: z.string(),
    createdAt: z.iso.datetime(),
    lastUsedAt: z.iso.datetime().nullable(),
    createdBy: z.object({ name: z.string(), email: z.string() }),
  })
  .openapi("ApiKey");

const NewApiKey = z.object({
  name: z.string().trim().min(1).max(60),
});

const toJson = (key: ApiKeySummary): z.infer<typeof ApiKeyJson> => ({
  ...key,
  createdAt: key.createdAt.toISOString(),
  lastUsedAt: key.lastUsedAt?.toISOString() ?? null,
});

/**
 * A workspace's API keys, for AI agents and scripts. Only owners and admins
 * manage them, and only from the dashboard: a key can't list, make or
 * revoke keys.
 */
export function apiKeyRoutes({ db, logger }: AppDeps) {
  const managers = requireWorkspace(db, ["owner", "admin"]);
  const path = "/v1/workspaces/{workspaceId}/api-keys";

  const list = createRoute({
    method: "get",
    path,
    summary: "The workspace's API keys",
    middleware: [browserOnly, managers] as const,
    request: { params: Params },
    responses: {
      200: {
        description: "Keys, newest first",
        content: json(z.object({ apiKeys: z.array(ApiKeyJson) })),
      },
      ...workspaceErrors,
    },
  });

  const create = createRoute({
    method: "post",
    path,
    summary: "Create an API key that acts as you in this workspace",
    middleware: [browserOnly, managers] as const,
    request: {
      params: Params,
      body: { required: true, content: json(NewApiKey) },
    },
    responses: {
      201: {
        description: "The key, shown this once",
        content: json(z.object({ key: z.string(), apiKey: ApiKeyJson })),
      },
      ...workspaceErrors,
      409: errorResponse("The workspace has the most keys allowed"),
    },
  });

  const revoke = createRoute({
    method: "delete",
    path: `${path}/{apiKeyId}`,
    summary: "Revoke an API key; it stops working at once",
    middleware: [browserOnly, managers] as const,
    request: { params: Params.extend({ apiKeyId: z.uuid() }) },
    responses: {
      204: { description: "Revoked" },
      ...workspaceErrors,
    },
  });

  return new OpenAPIHono<AppEnv>()
    .openapi(list, async (c) => {
      const keys = await listApiKeys(db, c.get("workspace").id);
      return c.json({ apiKeys: keys.map(toJson) }, 200);
    })
    .openapi(create, async (c) => {
      const workspaceId = c.get("workspace").id;
      const created = await createApiKey(db, {
        workspaceId,
        creator: c.get("session").user,
        name: c.req.valid("json").name,
      });
      if (!created) {
        return c.json(
          {
            error: "too_many_api_keys",
            problems: [
              `A workspace can have ${MAX_KEYS_PER_WORKSPACE} API keys. Revoke one you no longer use.`,
            ],
          },
          409,
        );
      }
      logger.info(
        { workspaceId, apiKeyId: created.apiKey.id },
        "api key created",
      );
      return c.json({ key: created.key, apiKey: toJson(created.apiKey) }, 201);
    })
    .openapi(revoke, async (c) => {
      const workspaceId = c.get("workspace").id;
      const { apiKeyId } = c.req.valid("param");
      if (!(await revokeApiKey(db, { workspaceId, apiKeyId }))) {
        return c.json({ error: "api_key_not_found" }, 404);
      }
      logger.info({ workspaceId, apiKeyId }, "api key revoked");
      return c.body(null, 204);
    });
}
