import {
  type Database,
  type MigrationRawRow,
  migrationUploadRows,
  migrationUploads,
} from "@dop/db";
import { and, eq } from "drizzle-orm";
import { assertExportSource } from "./normalization-errors.ts";
import { MigrationConflict } from "./records.ts";
import { exportHeaders, streamExport } from "./stream-export.ts";
import { readUploadChunks } from "./upload-reader.ts";

export type WorkerClaim = { jobId: string; signal: AbortSignal };
export async function inspectUpload(
  db: Database,
  uploadId: string,
  claim: WorkerClaim,
) {
  const [upload] = await db
    .select()
    .from(migrationUploads)
    .where(eq(migrationUploads.id, uploadId));
  if (
    !upload ||
    upload.queueJobId !== claim.jobId ||
    ["ready", "blocked", "failed"].includes(upload.status)
  )
    return;
  claim.signal.throwIfAborted();
  const attemptId = crypto.randomUUID();
  await db
    .update(migrationUploads)
    .set({ status: "reading", error: null, attemptId, updatedAt: new Date() })
    .where(
      and(
        eq(migrationUploads.id, upload.id),
        eq(migrationUploads.workspaceId, upload.workspaceId),
        eq(migrationUploads.queueJobId, claim.jobId),
      ),
    );
  const headers = new Set(upload.headers);
  let position = 0;
  let pending: { position: number; data: MigrationRawRow }[] = [];
  const scope = {
    workspaceId: upload.workspaceId,
    uploadId,
    signal: claim.signal,
  };
  for await (const data of streamExport({
    format: upload.format,
    chunks: readUploadChunks(db, scope),
  })) {
    claim.signal.throwIfAborted();
    if (!position) assertExportSource({ ...upload, row: data });
    addHeaders(headers, data);
    if (position >= upload.records) pending.push({ position, data });
    position++;
    if (pending.length === 200) {
      if (
        !(await saveRows(
          db,
          { ...scope, attemptId, headers: [...headers], records: position },
          pending,
        ))
      )
        return;
      pending = [];
    }
  }
  if (!position)
    throw new MigrationConflict(
      "This file has no records. Choose a populated export.",
    );
  if (
    !(await saveRows(
      db,
      { ...scope, attemptId, headers: [...headers], records: position },
      pending,
    ))
  )
    return;
  claim.signal.throwIfAborted();
  await db
    .update(migrationUploads)
    .set({ status: "ready", error: null, updatedAt: new Date() })
    .where(
      and(
        eq(migrationUploads.id, uploadId),
        eq(migrationUploads.workspaceId, upload.workspaceId),
        eq(migrationUploads.attemptId, attemptId),
      ),
    );
}
function saveRows(
  db: Database,
  scope: {
    workspaceId: string;
    uploadId: string;
    attemptId: string;
    headers: string[];
    records: number;
    signal: AbortSignal;
  },
  rows: { position: number; data: MigrationRawRow }[],
) {
  return db.transaction(async (tx) => {
    scope.signal.throwIfAborted();
    const where = and(
      eq(migrationUploads.id, scope.uploadId),
      eq(migrationUploads.workspaceId, scope.workspaceId),
      eq(migrationUploads.attemptId, scope.attemptId),
    );
    const [upload] = await tx
      .select()
      .from(migrationUploads)
      .where(where)
      .for("update");
    if (!upload) return false;
    if (rows.length)
      await tx.insert(migrationUploadRows).values(
        rows.map((row) => ({
          ...row,
          uploadId: scope.uploadId,
          workspaceId: scope.workspaceId,
        })),
      );
    scope.signal.throwIfAborted();
    await tx
      .update(migrationUploads)
      .set({
        records: scope.records,
        headers: scope.headers,
        updatedAt: new Date(),
      })
      .where(where);
    return true;
  });
}

function addHeaders(headers: Set<string>, data: MigrationRawRow) {
  for (const header of exportHeaders(data))
    if (headers.size < 100) headers.add(header);
}
