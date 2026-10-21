import { OpenAPIHono } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, WorkspaceEnv } from "../context.ts";
import {
  aiConnectionStatus,
  changeAiConnection,
  connectAiKey,
  resolveAiKey,
} from "../migrations/ai-credentials.ts";
import { AiProviderError } from "../migrations/ai-errors.ts";
import { listAiModels } from "../migrations/ai-models.ts";
import {
  connectAiRoute,
  defaultAiRoute,
  disconnectAiRoute,
  listAiRoute,
  modelsAiRoute,
} from "./migration-ai-contracts.ts";

export function migrationAiProviderRoutes(deps: AppDeps) {
  const app = new OpenAPIHono<WorkspaceEnv>();
  app.use(
    "/v1/workspaces/:workspaceId/migrations/ai/*",
    requireWorkspace(deps.db, ["owner", "admin"]),
  );
  app.use(
    "/v1/workspaces/:workspaceId/migrations/ai/*",
    bodyLimit({ maxSize: 25_000 }),
  );
  return app
    .openapi(listAiRoute, async (c) =>
      c.json(await aiConnectionStatus(deps.db, c.get("workspace").id), 200),
    )
    .openapi(connectAiRoute, async (c) => {
      try {
        return c.json(
          await connectAiKey(deps, {
            ...c.req.valid("json"),
            workspaceId: c.get("workspace").id,
            userId: c.get("session").user.id,
          }),
          200,
        );
      } catch (error) {
        return c.json(aiFailure(error), 502);
      }
    })
    .openapi(defaultAiRoute, async (c) => {
      try {
        return c.json(
          await changeAiConnection(deps.db, {
            workspaceId: c.get("workspace").id,
            provider: c.req.valid("param").provider,
            disconnect: false,
          }),
          200,
        );
      } catch (error) {
        return c.json(aiFailure(error), 502);
      }
    })
    .openapi(disconnectAiRoute, async (c) => {
      try {
        return c.json(
          await changeAiConnection(deps.db, {
            workspaceId: c.get("workspace").id,
            provider: c.req.valid("param").provider,
            disconnect: true,
          }),
          200,
        );
      } catch (error) {
        return c.json(aiFailure(error), 502);
      }
    })
    .openapi(modelsAiRoute, async (c) => {
      try {
        const input = c.req.valid("json");
        const apiKey = await resolveAiKey(deps, {
          ...input,
          workspaceId: c.get("workspace").id,
        });
        return c.json(
          await listAiModels({ provider: input.provider, apiKey }),
          200,
        );
      } catch (error) {
        return c.json(aiFailure(error), 502);
      }
    });
}
function aiFailure(error: unknown) {
  if (error instanceof AiProviderError)
    return { error: error.code, problems: [error.message] };
  return {
    error: "provider_unavailable",
    problems: ["Could not complete this AI provider request. Try again."],
  };
}
