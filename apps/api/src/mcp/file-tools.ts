import { dataOrThrow } from "@dop/api-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  NewProgramFileJson,
  RenameProgramFileJson,
} from "../programs/file-json.ts";
import { FILES_PATH } from "../routes/files.ts";
import { apiResult, changes, destructive, readOnly } from "./result.ts";
import type { McpContext } from "./setup-tools.ts";

/** The banners and files a company shares with its approved affiliates. */
export function registerFileTools(
  server: McpServer,
  { api, workspaceId }: McpContext,
) {
  server.registerTool(
    "list_program_files",
    {
      description:
        "List a program's banners and other files that approved affiliates download from their portal, oldest first. Each has its address (url, on the dashboard's origin) and, for images, its size in pixels.",
      inputSchema: { programId: z.uuid() },
      annotations: readOnly,
    },
    ({ programId }) =>
      apiResult(() =>
        dataOrThrow(
          api.GET(FILES_PATH, { params: { path: { workspaceId, programId } } }),
        ),
      ),
  );
  server.registerTool(
    "add_program_file",
    {
      description:
        "Share a banner or file with a program's approved affiliates: a PNG, JPEG, WebP, GIF, PDF or zip, as base64. They see it in their portal at once, and for images get banner code with their own link. Anyone with the file's address can open it. Requests to this tool are capped at about 1.4 MB of file; send larger files (up to 5 MB) to the REST API. Owners and admins only.",
      inputSchema: NewProgramFileJson.extend({ programId: z.uuid() }),
      annotations: changes,
    },
    ({ programId, name, fileName, data }) =>
      apiResult(() =>
        dataOrThrow(
          api.POST(FILES_PATH, {
            params: { path: { workspaceId, programId } },
            body: { fileName, data, ...(name === undefined ? {} : { name }) },
          }),
        ),
      ),
  );
  server.registerTool(
    "rename_program_file",
    {
      description:
        "Change the name affiliates see for a file. Its address stays the same. Owners and admins only.",
      inputSchema: RenameProgramFileJson.extend({
        programId: z.uuid(),
        fileId: z.uuid(),
      }),
      annotations: changes,
    },
    ({ programId, fileId, name }) =>
      apiResult(() =>
        dataOrThrow(
          api.PATCH(`${FILES_PATH}/{fileId}`, {
            params: { path: { workspaceId, programId, fileId } },
            body: { name },
          }),
        ),
      ),
  );
  server.registerTool(
    "delete_program_file",
    {
      description:
        "Remove a file from affiliates' portals. Its address stops working, so banners affiliates already put on their sites break. It can't be brought back; ask the owner first. Owners and admins only.",
      inputSchema: { programId: z.uuid(), fileId: z.uuid() },
      annotations: destructive,
    },
    ({ programId, fileId }) =>
      apiResult(async () => {
        await dataOrThrow(
          api.DELETE(`${FILES_PATH}/{fileId}`, {
            params: { path: { workspaceId, programId, fileId } },
          }),
        );
        return { fileId, removed: true };
      }),
  );
}
