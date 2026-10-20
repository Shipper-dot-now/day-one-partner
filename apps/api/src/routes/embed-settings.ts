import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { embedSettings, rotateEmbedSecret } from "../embed/secret.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";

const ProgramParams = z.object({
  workspaceId: z.string().min(1),
  programId: z.uuid(),
});
const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});
const notFound = errorResponse("No such program");

const EmbedSettingsJson = z
  .object({
    /** The page the company's app frames, with ?token= added. */
    embedUrl: z.url(),
    /** When the current secret was made; null until there is one. */
    secretCreatedAt: z.iso.datetime().nullable(),
  })
  .openapi("EmbedSettings");

/** How a company embeds its refer-a-friend page in its own app. */
export function embedSettingsRoutes({ db, cipher, urls }: AppDeps) {
  const managers = requireWorkspace(db, ["owner", "admin"]);
  const base = "/v1/workspaces/{workspaceId}/programs/{programId}/embed";

  const get = createRoute({
    method: "get",
    path: base,
    summary: "The program's refer-a-friend embed settings",
    middleware: [managers] as const,
    request: { params: ProgramParams },
    responses: {
      200: { description: "Settings", content: json(EmbedSettingsJson) },
      ...workspaceErrors,
      404: notFound,
    },
  });

  const rotate = createRoute({
    method: "post",
    path: `${base}/secret`,
    summary: "Create or replace the secret the company signs tokens with",
    middleware: [managers] as const,
    request: { params: ProgramParams },
    responses: {
      200: {
        description: "The new secret, shown this once",
        content: json(z.object({ secret: z.string() })),
      },
      ...workspaceErrors,
      404: notFound,
    },
  });

  return new OpenAPIHono<AppEnv>()
    .openapi(get, async (c) => {
      const settings = await embedSettings(db, {
        workspaceId: c.get("workspace").id,
        programId: c.req.valid("param").programId,
      });
      if (!settings) return c.json({ error: "program_not_found" }, 404);
      return c.json(
        {
          embedUrl: new URL(`/embed/${settings.slug}`, urls.web).toString(),
          secretCreatedAt: settings.secretCreatedAt?.toISOString() ?? null,
        },
        200,
      );
    })
    .openapi(rotate, async (c) => {
      const secret = await rotateEmbedSecret(db, {
        workspaceId: c.get("workspace").id,
        programId: c.req.valid("param").programId,
        cipher,
        now: new Date(),
      });
      if (!secret) return c.json({ error: "program_not_found" }, 404);
      return c.json({ secret }, 200);
    });
}
