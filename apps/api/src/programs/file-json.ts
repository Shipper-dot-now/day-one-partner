import { PROGRAM_FILE_TYPES } from "@dop/core";
import { z } from "@hono/zod-openapi";
import { MAX_PROGRAM_FILE_BASE64 } from "./files.ts";

export const ProgramFileJson = z
  .object({
    id: z.uuid(),
    /** What affiliates see, such as "Leaderboard banner". */
    name: z.string(),
    /** What the download is called. */
    fileName: z.string(),
    /** What the file really is, from its bytes. */
    type: z.enum(PROGRAM_FILE_TYPES),
    /** In bytes. */
    size: z.int().positive(),
    /** In pixels, for images; null for other files. */
    width: z.int().positive().nullable(),
    height: z.int().positive().nullable(),
    /**
     * Where the file is served, relative to this origin. Anyone with the
     * address can open it, so affiliates can put banners on their sites.
     */
    url: z.string(),
    createdAt: z.iso.datetime(),
  })
  .openapi("ProgramFile");

export const NewProgramFileJson = z
  .object({
    /** What affiliates see; the file name without its extension if left out. */
    name: z.string().trim().max(100).optional(),
    fileName: z.string().trim().min(1).max(255),
    /** The file as base64: a PNG, JPEG, WebP, GIF, PDF or zip of at most 5 MB. */
    data: z.base64().min(1).max(MAX_PROGRAM_FILE_BASE64),
  })
  .openapi("NewProgramFile");

export const RenameProgramFileJson = z
  .object({ name: z.string().trim().min(1).max(100) })
  .openapi("RenameProgramFile");
