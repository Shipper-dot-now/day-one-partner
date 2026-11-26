import {
  CHECK_STATUSES,
  runSetupChecks,
  SETUP_CHECK_IDS,
  SETUP_FIXES,
} from "@dop/core";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { workspaceErrors } from "../lib/openapi.ts";
import { loadSetupFacts } from "../setup/load-facts.ts";

const SetupCheckJson = z
  .object({
    id: z.enum(SETUP_CHECK_IDS),
    status: z.enum(CHECK_STATUSES),
    title: z.string(),
    detail: z.string(),
    /** What to do next; null when there's nothing the company can do. */
    fix: z.enum(SETUP_FIXES).nullable(),
  })
  .openapi("SetupCheck");

const SetupReportJson = z
  .object({
    checks: z.array(SetupCheckJson),
    checkedAt: z.iso.datetime(),
  })
  .openapi("SetupReport");

export function setupCheckRoutes({ db, stripe }: AppDeps) {
  const run = createRoute({
    method: "get",
    path: "/v1/workspaces/{workspaceId}/setup-check",
    summary: "Whether the workspace's tracking and payments connection work",
    middleware: [requireWorkspace(db, ["owner", "admin", "member"])] as const,
    request: { params: z.object({ workspaceId: z.string().min(1) }) },
    responses: {
      200: {
        description: "Every check, in the order to fix them",
        content: { "application/json": { schema: SetupReportJson } },
      },
      ...workspaceErrors,
    },
  });

  return new OpenAPIHono<AppEnv>().openapi(run, async (c) => {
    const workspaceId = c.get("workspace").id;
    const now = new Date();
    const connection =
      (await stripe.connections.findForWorkspace(
        workspaceId,
        stripe.livemode,
      )) ?? null;
    const facts = await loadSetupFacts(db, {
      workspaceId,
      livemode: stripe.livemode,
      connection,
      now,
    });
    return c.json(
      { checks: runSetupChecks(facts), checkedAt: now.toISOString() },
      200,
    );
  });
}
