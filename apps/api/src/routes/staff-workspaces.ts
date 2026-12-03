import { isFreeWorkspace, organization, setFreeWorkspace } from "@dop/db";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import { requireStaff } from "../auth/staff.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse } from "../lib/openapi.ts";

const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});
const WorkspaceParams = z.object({ workspaceId: z.string().min(1) });

/** Whether a workspace is exempt from billing. */
const FreeWorkspaceJson = z
  .object({
    workspaceId: z.string(),
    name: z.string(),
    /** Never charged a fee, never warned, locked or paused. */
    free: z.boolean(),
  })
  .openapi("FreeWorkspace");

const SetFreeWorkspaceJson = z
  .object({ free: z.boolean() })
  .openapi("SetFreeWorkspace");

const errors = {
  401: errorResponse("Not signed in"),
  403: errorResponse("Not Day One Partner staff"),
  404: errorResponse("No such workspace"),
};

/** Our staff exempt single workspaces from billing, such as our own. */
export function staffWorkspaceRoutes({ db, staffEmails }: AppDeps) {
  const staff = requireStaff(staffEmails);

  const view = createRoute({
    method: "get",
    path: "/v1/staff/workspaces/{workspaceId}/free",
    summary: "Whether a workspace is exempt from billing",
    middleware: [staff] as const,
    request: { params: WorkspaceParams },
    responses: {
      200: { description: "The workspace", content: json(FreeWorkspaceJson) },
      ...errors,
    },
  });

  const save = createRoute({
    method: "put",
    path: "/v1/staff/workspaces/{workspaceId}/free",
    summary: "Exempt a workspace from billing, or end its exemption",
    middleware: [staff] as const,
    request: {
      params: WorkspaceParams,
      body: { content: json(SetFreeWorkspaceJson), required: true },
    },
    responses: {
      200: { description: "Saved", content: json(FreeWorkspaceJson) },
      ...errors,
    },
  });

  const workspaceOf = async (workspaceId: string) => {
    const [row] = await db
      .select({ workspaceId: organization.id, name: organization.name })
      .from(organization)
      .where(eq(organization.id, workspaceId));
    if (!row) return null;
    return { ...row, free: await isFreeWorkspace(db, workspaceId) };
  };

  return new OpenAPIHono<AppEnv>()
    .openapi(view, async (c) => {
      const found = await workspaceOf(c.req.valid("param").workspaceId);
      if (!found) return c.json({ error: "not_found" }, 404);
      return c.json(found, 200);
    })
    .openapi(save, async (c) => {
      const { workspaceId } = c.req.valid("param");
      if (!(await workspaceOf(workspaceId))) {
        return c.json({ error: "not_found" }, 404);
      }
      await setFreeWorkspace(db, {
        workspaceId,
        free: c.req.valid("json").free,
        staffUserId: c.get("session").user.id,
      });
      const saved = await workspaceOf(workspaceId);
      if (!saved) return c.json({ error: "not_found" }, 404);
      return c.json(saved, 200);
    });
}
