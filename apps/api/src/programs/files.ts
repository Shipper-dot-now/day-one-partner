import {
  cleanFileName,
  imageSizeOf,
  MAX_FILES_PER_PROGRAM,
  MAX_PROGRAM_FILE_BYTES,
  MAX_WORKSPACE_FILE_BYTES,
  programFileTypeOf,
} from "@dop/core";
import {
  type Database,
  organization,
  type ProgramFile,
  programFileContents,
  programFiles,
  programs,
} from "@dop/db";
import { and, asc, count, eq, inArray, sum } from "drizzle-orm";

type ProgramRef = { workspaceId: string; programId: string };
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** Longest base64 text whose bytes fit the cap. */
export const MAX_PROGRAM_FILE_BASE64 =
  Math.ceil(MAX_PROGRAM_FILE_BYTES / 3) * 4;

/**
 * Where a file is served. Anyone with the address may open it, so an
 * affiliate can put a banner on their own site; the ID can't be guessed.
 * The name stays out of it: ad blockers drop addresses that look like ads,
 * such as "leaderboard-728x90.png", and banners are often named that way.
 */
export const fileUrl = (file: Pick<ProgramFile, "id">) =>
  `/v1/files/${file.id}`;

/** A file as the API returns it, to companies and affiliates alike. */
export const fileToJson = (file: ProgramFile) => ({
  id: file.id,
  name: file.name,
  fileName: file.fileName,
  type: file.type,
  size: file.size,
  width: file.width,
  height: file.height,
  url: fileUrl(file),
  createdAt: file.createdAt.toISOString(),
});

const inProgram = ({ workspaceId, programId }: ProgramRef) =>
  and(
    eq(programFiles.workspaceId, workspaceId),
    eq(programFiles.programId, programId),
  );

/** A program's files, oldest first, so the company decides the order. */
export function listFiles(
  db: Database,
  ref: ProgramRef,
): Promise<ProgramFile[]> {
  return db
    .select()
    .from(programFiles)
    .where(inProgram(ref))
    .orderBy(asc(programFiles.createdAt), asc(programFiles.id));
}

/** Files for several programs at once, by program. */
export async function filesByProgram(
  db: Database,
  programIds: string[],
): Promise<Map<string, ProgramFile[]>> {
  const byProgram = new Map<string, ProgramFile[]>();
  if (programIds.length === 0) return byProgram;
  const rows = await db
    .select()
    .from(programFiles)
    .where(inArray(programFiles.programId, programIds))
    .orderBy(asc(programFiles.createdAt), asc(programFiles.id));
  for (const row of rows) {
    const list = byProgram.get(row.programId);
    if (list) list.push(row);
    else byProgram.set(row.programId, [row]);
  }
  return byProgram;
}

export type FileRefusal =
  | "program_not_found"
  | "invalid_file"
  | "file_too_large"
  | "too_many_files"
  | "storage_full";

export type NewFile = {
  /** What affiliates see; the file name without its extension if absent. */
  name?: string | undefined;
  fileName: string;
  /** The file as base64. */
  data: string;
};

function decode(base64: string): Uint8Array<ArrayBuffer> | null {
  try {
    return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

/** The file's columns from what was sent, or why it can't be stored. */
function fileColumns(input: NewFile) {
  if (input.data.length > MAX_PROGRAM_FILE_BASE64) return "file_too_large";
  const bytes = decode(input.data);
  if (!bytes || bytes.length === 0) return "invalid_file";
  if (bytes.length > MAX_PROGRAM_FILE_BYTES) return "file_too_large";
  // What the file really is, not what the browser called it.
  const type = programFileTypeOf(bytes);
  if (!type) return "invalid_file";
  const fileName = cleanFileName(input.fileName);
  const name =
    input.name?.trim() || fileName.replace(/\.[^.]+$/, "").trim() || fileName;
  const size = imageSizeOf(bytes, type);
  return {
    name: name.slice(0, 100),
    fileName,
    type,
    size: bytes.length,
    width: size?.width ?? null,
    height: size?.height ?? null,
  } as const;
}

/** What the workspace and program already hold. */
async function usage(tx: Transaction, ref: ProgramRef) {
  // One after the other: a transaction runs one query at a time.
  const [inProgramCount] = await tx
    .select({ files: count() })
    .from(programFiles)
    .where(inProgram(ref));
  const [inWorkspace] = await tx
    .select({ bytes: sum(programFiles.size) })
    .from(programFiles)
    .where(eq(programFiles.workspaceId, ref.workspaceId));
  return {
    files: inProgramCount?.files ?? 0,
    bytes: Number(inWorkspace?.bytes ?? 0),
  };
}

/** Stores a file for the program's affiliates, or says why it can't. */
export async function addFile(
  db: Database,
  input: ProgramRef & { file: NewFile },
): Promise<
  { ok: true; file: ProgramFile } | { ok: false; reason: FileRefusal }
> {
  const columns = fileColumns(input.file);
  if (typeof columns === "string") return { ok: false, reason: columns };
  return await db.transaction(async (tx) => {
    // Holds other uploads in this workspace until this one commits, so two
    // at once can't both pass the limits.
    await tx
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.id, input.workspaceId))
      .for("update");
    const [program] = await tx
      .select({ id: programs.id })
      .from(programs)
      .where(
        and(
          eq(programs.id, input.programId),
          eq(programs.workspaceId, input.workspaceId),
        ),
      );
    if (!program) return { ok: false, reason: "program_not_found" } as const;
    const used = await usage(tx, input);
    if (used.files >= MAX_FILES_PER_PROGRAM) {
      return { ok: false, reason: "too_many_files" } as const;
    }
    if (used.bytes + columns.size > MAX_WORKSPACE_FILE_BYTES) {
      return { ok: false, reason: "storage_full" } as const;
    }
    const [file] = await tx
      .insert(programFiles)
      .values({
        workspaceId: input.workspaceId,
        programId: input.programId,
        ...columns,
      })
      .returning();
    if (!file) throw new Error("Program file insert returned no row");
    await tx
      .insert(programFileContents)
      .values({ fileId: file.id, base64: input.file.data });
    return { ok: true, file } as const;
  });
}

/** Renames a file; null when there's no such file in the program. */
export async function renameFile(
  db: Database,
  input: ProgramRef & { fileId: string; name: string },
): Promise<ProgramFile | null> {
  const [file] = await db
    .update(programFiles)
    .set({ name: input.name })
    .where(and(inProgram(input), eq(programFiles.id, input.fileId)))
    .returning();
  return file ?? null;
}

/** Removes a file and its bytes; false when there was none. */
export async function deleteFile(
  db: Database,
  input: ProgramRef & { fileId: string },
): Promise<boolean> {
  const deleted = await db
    .delete(programFiles)
    .where(and(inProgram(input), eq(programFiles.id, input.fileId)))
    .returning({ id: programFiles.id });
  return deleted.length > 0;
}

/** A file's bytes and how to serve them; null when there's none. */
export async function findFileContent(db: Database, fileId: string) {
  const [row] = await db
    .select({
      type: programFiles.type,
      fileName: programFiles.fileName,
      base64: programFileContents.base64,
    })
    .from(programFiles)
    .innerJoin(
      programFileContents,
      eq(programFileContents.fileId, programFiles.id),
    )
    .where(eq(programFiles.id, fileId));
  if (!row) return null;
  const bytes = decode(row.base64);
  if (!bytes) return null;
  return { type: row.type, fileName: row.fileName, bytes };
}
