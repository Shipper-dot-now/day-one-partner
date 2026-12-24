import { isImageType } from "@dop/core";
import type { Database } from "@dop/db";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { requireWorkspace } from "../auth/middleware.ts";
import type { AppDeps, AppEnv } from "../context.ts";
import { errorResponse, workspaceErrors } from "../lib/openapi.ts";
import {
  NewProgramFileJson,
  ProgramFileJson,
  RenameProgramFileJson,
} from "../programs/file-json.ts";
import {
  addFile,
  deleteFile,
  type FileRefusal,
  fileToJson,
  findFileContent,
  listFiles,
  renameFile,
} from "../programs/files.ts";
import { isWorkspaceProgram } from "../programs/posts.ts";

const ProgramParams = z.object({
  workspaceId: z.string().min(1),
  programId: z.uuid(),
});
const FileParams = ProgramParams.extend({ fileId: z.uuid() });
const json = <T extends z.ZodType>(schema: T) => ({
  "application/json": { schema },
});
const notFound = errorResponse("No such program or file");

export const FILES_PATH =
  "/v1/workspaces/{workspaceId}/programs/{programId}/files";

const PROBLEMS: Record<Exclude<FileRefusal, "program_not_found">, string> = {
  invalid_file: "Send a PNG, JPEG, WebP, GIF, PDF or zip file.",
  file_too_large: "Files can be at most 5 MB.",
  too_many_files: "A program can have at most 50 files. Remove one first.",
  storage_full:
    "Your files together can be at most 100 MB. Remove some to make room.",
};

/** The files endpoints' contracts; anyone in the workspace may read. */
function fileRouteDefinitions(db: Database) {
  const managers = requireWorkspace(db, ["owner", "admin"]);

  const list = createRoute({
    method: "get",
    path: FILES_PATH,
    summary: "A program's banners and files",
    middleware: [requireWorkspace(db, ["owner", "admin", "member"])] as const,
    request: { params: ProgramParams },
    responses: {
      200: {
        description: "Oldest first",
        content: json(z.object({ files: z.array(ProgramFileJson) })),
      },
      ...workspaceErrors,
      404: notFound,
    },
  });

  const create = createRoute({
    method: "post",
    path: FILES_PATH,
    summary: "Share a banner or file with the program's affiliates",
    description:
      "Approved affiliates see it in their portal at once, with a download and, for images, banner code with their own link. Anyone with the file's address can open it.",
    middleware: [managers] as const,
    request: {
      params: ProgramParams,
      body: { required: true, content: json(NewProgramFileJson) },
    },
    responses: {
      201: { description: "Stored", content: json(ProgramFileJson) },
      ...workspaceErrors,
      404: notFound,
      422: errorResponse(
        "Not stored: invalid_file, file_too_large, too_many_files or storage_full",
      ),
    },
  });

  const rename = createRoute({
    method: "patch",
    path: `${FILES_PATH}/{fileId}`,
    summary: "Rename a file",
    middleware: [managers] as const,
    request: {
      params: FileParams,
      body: { required: true, content: json(RenameProgramFileJson) },
    },
    responses: {
      200: { description: "Renamed", content: json(ProgramFileJson) },
      ...workspaceErrors,
      404: notFound,
    },
  });

  const remove = createRoute({
    method: "delete",
    path: `${FILES_PATH}/{fileId}`,
    summary: "Remove a file",
    description:
      "Affiliates no longer see it, and its address stops working, including banners already on their sites.",
    middleware: [managers] as const,
    request: { params: FileParams },
    responses: {
      204: { description: "Removed" },
      ...workspaceErrors,
      404: notFound,
    },
  });

  return { list, create, rename, remove };
}

/** How a stored file is sent: images show, everything else downloads. */
function fileHeaders(file: { type: string; fileName: string }) {
  const disposition = isImageType(file.type) ? "inline" : "attachment";
  return {
    "Content-Type": file.type,
    "Content-Disposition": `${disposition}; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    // A file's bytes never change: a new upload gets a new address.
    "Cache-Control": "public, max-age=86400, immutable",
    "X-Content-Type-Options": "nosniff",
    // Nothing a file holds may run as part of our site.
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "cross-origin",
  };
}

/** The banners and files a company shares with its affiliates. */
export function fileRoutes({ db }: AppDeps) {
  const { list, create, rename, remove } = fileRouteDefinitions(db);
  return (
    new OpenAPIHono<AppEnv>()
      .openapi(list, async (c) => {
        const ref = {
          workspaceId: c.get("workspace").id,
          programId: c.req.valid("param").programId,
        };
        if (!(await isWorkspaceProgram(db, ref))) {
          return c.json({ error: "program_not_found" }, 404);
        }
        const files = await listFiles(db, ref);
        return c.json({ files: files.map(fileToJson) }, 200);
      })
      .openapi(create, async (c) => {
        const result = await addFile(db, {
          workspaceId: c.get("workspace").id,
          programId: c.req.valid("param").programId,
          file: c.req.valid("json"),
        });
        if (result.ok) return c.json(fileToJson(result.file), 201);
        if (result.reason === "program_not_found") {
          return c.json({ error: result.reason }, 404);
        }
        return c.json(
          { error: result.reason, problems: [PROBLEMS[result.reason]] },
          422,
        );
      })
      .openapi(rename, async (c) => {
        const { programId, fileId } = c.req.valid("param");
        const file = await renameFile(db, {
          workspaceId: c.get("workspace").id,
          programId,
          fileId,
          name: c.req.valid("json").name,
        });
        if (!file) return c.json({ error: "file_not_found" }, 404);
        return c.json(fileToJson(file), 200);
      })
      .openapi(remove, async (c) => {
        const { programId, fileId } = c.req.valid("param");
        const deleted = await deleteFile(db, {
          workspaceId: c.get("workspace").id,
          programId,
          fileId,
        });
        if (!deleted) return c.json({ error: "file_not_found" }, 404);
        return c.body(null, 204);
      })
      // The file itself, for the portal and affiliates' sites: bytes, so not
      // in the JSON API's document. Its name goes in Content-Disposition.
      .get("/v1/files/:fileId", async (c) => {
        const fileId = c.req.param("fileId");
        if (!z.uuid().safeParse(fileId).success) {
          return c.json({ error: "not_found" }, 404);
        }
        const file = await findFileContent(db, fileId);
        if (!file) return c.json({ error: "not_found" }, 404);
        return c.body(file.bytes, 200, fileHeaders(file));
      })
  );
}
