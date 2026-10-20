import type { Database } from "@dop/db";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import { PromoPostInputJson, PromoPostJson } from "../programs/json.ts";
import {
  createPost,
  deletePost,
  isWorkspaceProgram,
  listPosts,
  postToJson,
  updatePost,
} from "../programs/posts.ts";

const ProgramParams = z.object({
  workspaceId: z.string().min(1),
  programId: z.uuid(),
});
const PostParams = ProgramParams.extend({ postId: z.uuid() });
const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});
const notFound = errorResponse("No such program or post");

const base = "/v1/workspaces/{workspaceId}/programs/{programId}/posts";

/** The posts endpoints' contracts; anyone in the workspace may read. */
function postRouteDefinitions(db: Database) {
  const managers = requireWorkspace(db, ["owner", "admin"]);

  const list = createRoute({
    method: "get",
    path: base,
    summary: "A program's ready-made posts",
    middleware: [requireWorkspace(db, ["owner", "admin", "member"])] as const,
    request: { params: ProgramParams },
    responses: {
      200: {
        description: "Oldest first",
        content: json(z.object({ posts: z.array(PromoPostJson) })),
      },
      ...workspaceErrors,
      404: notFound,
    },
  });

  const create = createRoute({
    method: "post",
    path: base,
    summary: "Write a post for promoters to share",
    middleware: [managers] as const,
    request: {
      params: ProgramParams,
      body: { required: true, content: json(PromoPostInputJson) },
    },
    responses: {
      201: { description: "Created", content: json(PromoPostJson) },
      ...workspaceErrors,
      404: notFound,
    },
  });

  const update = createRoute({
    method: "put",
    path: `${base}/{postId}`,
    summary: "Rewrite a post",
    middleware: [managers] as const,
    request: {
      params: PostParams,
      body: { required: true, content: json(PromoPostInputJson) },
    },
    responses: {
      200: { description: "Updated", content: json(PromoPostJson) },
      ...workspaceErrors,
      404: notFound,
    },
  });

  const remove = createRoute({
    method: "delete",
    path: `${base}/{postId}`,
    summary: "Remove a post",
    middleware: [managers] as const,
    request: { params: PostParams },
    responses: {
      204: { description: "Removed" },
      ...workspaceErrors,
      404: notFound,
    },
  });

  return { list, create, update, remove };
}

/** The ready-made posts a company writes for its promoters. */
export function postRoutes({ db }: AppDeps) {
  const { list, create, update, remove } = postRouteDefinitions(db);
  return new OpenAPIHono<AppEnv>()
    .openapi(list, async (c) => {
      const ref = {
        workspaceId: c.get("workspace").id,
        programId: c.req.valid("param").programId,
      };
      if (!(await isWorkspaceProgram(db, ref))) {
        return c.json({ error: "program_not_found" }, 404);
      }
      const posts = await listPosts(db, ref);
      return c.json({ posts: posts.map(postToJson) }, 200);
    })
    .openapi(create, async (c) => {
      const post = await createPost(db, {
        workspaceId: c.get("workspace").id,
        programId: c.req.valid("param").programId,
        content: c.req.valid("json"),
      });
      if (!post) return c.json({ error: "program_not_found" }, 404);
      return c.json(postToJson(post), 201);
    })
    .openapi(update, async (c) => {
      const { programId, postId } = c.req.valid("param");
      const post = await updatePost(db, {
        workspaceId: c.get("workspace").id,
        programId,
        postId,
        content: c.req.valid("json"),
      });
      if (!post) return c.json({ error: "post_not_found" }, 404);
      return c.json(postToJson(post), 200);
    })
    .openapi(remove, async (c) => {
      const { programId, postId } = c.req.valid("param");
      const deleted = await deletePost(db, {
        workspaceId: c.get("workspace").id,
        programId,
        postId,
      });
      if (!deleted) return c.json({ error: "post_not_found" }, 404);
      return c.body(null, 204);
    });
}
