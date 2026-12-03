import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import { BrandJson, findBrand, findLogo, saveBrand } from "../brands/store.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";

const params = z.object({ workspaceId: z.string().min(1) });
const path = "/v1/workspaces/{workspaceId}/brand";
const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});

/**
 * A company's logo and colour for its public sign-up pages, on our domain
 * and on its own. Kept in the database, so offered on every install.
 */
export function brandRoutes(deps: AppDeps) {
  const { db } = deps;

  const status = createRoute({
    method: "get",
    path,
    summary: "The workspace's logo and colour",
    middleware: [requireWorkspace(db, ["owner", "admin", "member"])] as const,
    request: { params },
    responses: {
      200: { description: "The brand", content: json(BrandJson) },
      ...workspaceErrors,
    },
  });

  const save = createRoute({
    method: "put",
    path,
    summary: "Set the workspace's logo and colour",
    description:
      "Send only what changes. `logo` is a PNG, JPEG or WebP of at most 200 KB as base64, or null to remove it; `color` is a hex colour, or null to go back to ours.",
    middleware: [requireWorkspace(db, ["owner", "admin"])] as const,
    request: {
      params,
      body: {
        required: true,
        content: json(
          z.object({
            color: z.string().max(20).nullable().optional(),
            logo: z.string().max(400_000).nullable().optional(),
          }),
        ),
      },
    },
    responses: {
      200: { description: "Saved", content: json(BrandJson) },
      ...workspaceErrors,
      422: errorResponse(
        "Not usable: invalid_color, invalid_logo or logo_too_large",
      ),
    },
  });

  return (
    new OpenAPIHono<AppEnv>()
      .openapi(status, async (c) =>
        c.json(await findBrand(db, c.get("workspace").id), 200),
      )
      .openapi(save, async (c) => {
        const result = await saveBrand(db, {
          workspaceId: c.get("workspace").id,
          changes: c.req.valid("json"),
        });
        if (!result.ok) return c.json({ error: result.reason }, 422);
        return c.json(result.brand, 200);
      })
      // The logo itself, for the public sign-up pages: an image, so not in
      // the JSON API's document.
      .get("/v1/brands/:workspaceId/logo", async (c) => {
        const logo = await findLogo(db, c.req.param("workspaceId"));
        if (!logo) return c.json({ error: "not_found" }, 404);
        return c.body(logo.bytes, 200, {
          "Content-Type": logo.type,
          "Cache-Control": "public, max-age=3600",
          "X-Content-Type-Options": "nosniff",
        });
      })
  );
}
