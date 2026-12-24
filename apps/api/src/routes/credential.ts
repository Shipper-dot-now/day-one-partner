import { organization } from "@dop/db";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import { API_KEY_PREFIX } from "../api-keys/keys.ts";
import { type BearerDeps, checkBearer } from "../auth/bearer.ts";
import type { AppEnv } from "../context.ts";
import { errorResponse } from "../lib/openapi.ts";

const CredentialJson = z
  .object({
    /** An API key, or an AI agent's sign-in. */
    kind: z.enum(["api_key", "agent"]),
    workspace: z.object({ id: z.string(), name: z.string() }),
    /** The member it acts as. */
    user: z.object({ name: z.string(), email: z.string() }),
  })
  .openapi("Credential");

const whoami = createRoute({
  method: "get",
  path: "/v1/credential",
  summary: "The workspace and member an API key or agent token acts as",
  description:
    "Send the key as `Authorization: Bearer …`. Integrations such as Zapier call this to check a key and to learn its workspace's id, which every other route needs.",
  responses: {
    200: {
      description: "Who the credential acts as",
      content: { "application/json": { schema: CredentialJson } },
    },
    401: errorResponse("No credential, or one that isn't valid"),
    429: errorResponse("Too many requests with this credential"),
  },
});

/** Who a bearer credential acts as: for integrations checking a key. */
export function credentialRoutes(deps: BearerDeps) {
  return new OpenAPIHono<AppEnv>().openapi(whoami, async (c) => {
    const check = await checkBearer(deps, c.req.header("authorization") ?? "");
    if (!check.ok && check.status === 429) {
      c.header("Retry-After", String(check.retryAfter));
      return c.json({ error: "rate_limited" }, 429);
    }
    if (!check.ok) return c.json({ error: "invalid_api_key" }, 401);
    const { workspaceId } = check.credential;
    const [workspace] = await deps.db
      .select({ id: organization.id, name: organization.name })
      .from(organization)
      .where(eq(organization.id, workspaceId));
    if (!workspace) return c.json({ error: "invalid_api_key" }, 401);
    const token = c.req.header("authorization")?.split(/\s+/)[1] ?? "";
    return c.json(
      {
        kind: token.startsWith(API_KEY_PREFIX)
          ? ("api_key" as const)
          : ("agent" as const),
        workspace,
        user: { name: check.user.name, email: check.user.email },
      },
      200,
    );
  });
}
