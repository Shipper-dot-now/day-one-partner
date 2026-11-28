import type { Program } from "@dop/db";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { signupPages } from "../custom-domains/store.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import {
  limitFromJson,
  programToJson,
  ruleFromJson,
} from "../programs/convert.ts";
import {
  NewProgramJson,
  ProgramChangesJson,
  ProgramJson,
  ProgramSummaryJson,
} from "../programs/json.ts";
import {
  affiliateCounts,
  createProgram,
  findProgram,
  listPrograms,
  updateProgram,
} from "../programs/store.ts";

const WorkspaceParams = z.object({ workspaceId: z.string().min(1) });
const ProgramParams = WorkspaceParams.extend({ programId: z.uuid() });
const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});

const writeErrors = {
  ...workspaceErrors,
  409: errorResponse("That sign-up address is taken"),
  422: errorResponse("The commission rule can't be used"),
};

/** A program with its sign-up link, on the company's own domain if it has one. */
async function programJson({ db, urls }: AppDeps, program: Program) {
  const pages = await signupPages(db, program.workspaceId, urls.web);
  return programToJson(program, pages);
}

/** The workspace's programs, each with how many affiliates it has. */
async function summaries({ db, urls }: AppDeps, workspaceId: string) {
  const [programs, counts, pages] = await Promise.all([
    listPrograms(db, workspaceId),
    affiliateCounts(db, workspaceId),
    signupPages(db, workspaceId, urls.web),
  ]);
  return programs.map((program) => ({
    ...programToJson(program, pages),
    affiliates: counts.get(program.id) ?? 0,
  }));
}

export function programRoutes(deps: AppDeps) {
  const { db } = deps;
  const managers = requireWorkspace(db, ["owner", "admin"]);

  const list = createRoute({
    method: "get",
    path: "/v1/workspaces/{workspaceId}/programs",
    summary: "The workspace's affiliate programs",
    middleware: [requireWorkspace(db, ["owner", "admin", "member"])] as const,
    request: { params: WorkspaceParams },
    responses: {
      200: {
        description: "Oldest first",
        content: json(z.object({ programs: z.array(ProgramSummaryJson) })),
      },
      ...workspaceErrors,
    },
  });

  const create = createRoute({
    method: "post",
    path: "/v1/workspaces/{workspaceId}/programs",
    summary: "Start an affiliate program",
    middleware: [managers] as const,
    request: {
      params: WorkspaceParams,
      body: { content: json(NewProgramJson), required: true },
    },
    responses: {
      201: { description: "Created", content: json(ProgramJson) },
      ...writeErrors,
    },
  });

  const update = createRoute({
    method: "patch",
    path: "/v1/workspaces/{workspaceId}/programs/{programId}",
    summary: "Change a program's settings",
    middleware: [managers] as const,
    request: {
      params: ProgramParams,
      body: { content: json(ProgramChangesJson), required: true },
    },
    responses: {
      200: { description: "Updated", content: json(ProgramJson) },
      ...writeErrors,
    },
  });

  return new OpenAPIHono<AppEnv>()
    .route("/", programReadRoutes(deps))
    .openapi(list, async (c) =>
      c.json({ programs: await summaries(deps, c.get("workspace").id) }, 200),
    )
    .openapi(create, async (c) => {
      const { commission, ...settings } = c.req.valid("json");
      const result = await createProgram(db, {
        workspaceId: c.get("workspace").id,
        settings: {
          ...settings,
          commission: ruleFromJson(commission),
          minimumPayout: limitFromJson(settings.minimumPayout),
          reviewAbove: limitFromJson(settings.reviewAbove),
        },
      });
      if (!result.ok) {
        if (result.reason === "invalid_commission") {
          return c.json(
            { error: result.reason, problems: result.problems },
            422,
          );
        }
        if (result.reason === "slug_taken") {
          return c.json({ error: result.reason }, 409);
        }
        return c.json({ error: "program_not_found" }, 404);
      }
      return c.json(await programJson(deps, result.program), 201);
    })
    .openapi(update, async (c) => {
      const { commission, minimumPayout, reviewAbove, ...changes } =
        c.req.valid("json");
      const result = await updateProgram(db, {
        workspaceId: c.get("workspace").id,
        programId: c.req.valid("param").programId,
        changes: {
          ...changes,
          ...(commission && { commission: ruleFromJson(commission) }),
          ...(minimumPayout !== undefined && {
            minimumPayout: limitFromJson(minimumPayout),
          }),
          ...(reviewAbove !== undefined && {
            reviewAbove: limitFromJson(reviewAbove),
          }),
        },
      });
      if (!result.ok) {
        if (result.reason === "invalid_commission") {
          return c.json(
            { error: result.reason, problems: result.problems },
            422,
          );
        }
        if (result.reason === "slug_taken") {
          return c.json({ error: result.reason }, 409);
        }
        return c.json({ error: "program_not_found" }, 404);
      }
      return c.json(await programJson(deps, result.program), 200);
    });
}

/** One program, as the list shows it. */
function programReadRoutes(deps: AppDeps) {
  const { db } = deps;
  const get = createRoute({
    method: "get",
    path: "/v1/workspaces/{workspaceId}/programs/{programId}",
    summary: "One affiliate program",
    middleware: [requireWorkspace(db, ["owner", "admin", "member"])] as const,
    request: { params: ProgramParams },
    responses: {
      200: { description: "The program", content: json(ProgramSummaryJson) },
      ...workspaceErrors,
      404: errorResponse("No such program in this workspace"),
    },
  });
  return new OpenAPIHono<AppEnv>().openapi(get, async (c) => {
    const found = await findProgram(db, {
      workspaceId: c.get("workspace").id,
      programId: c.req.valid("param").programId,
    });
    if (!found) return c.json({ error: "program_not_found" }, 404);
    return c.json(
      {
        ...(await programJson(deps, found.program)),
        affiliates: found.affiliates,
      },
      200,
    );
  });
}
