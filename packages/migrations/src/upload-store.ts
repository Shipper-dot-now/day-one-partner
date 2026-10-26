import { createHash } from "node:crypto";
import {
  type Database,
  type Executor,
  migrationUploadChunks,
  migrationUploads,
} from "@dop/db";
import { type JobQueue, jobs, transactionDb } from "@dop/queue";
import { and, eq } from "drizzle-orm";
import type { z } from "zod";
import {
  UploadCreate,
  type UploadPart,
  UploadStatus,
} from "./background-contracts.ts";
import { fingerprint, MigrationConflict } from "./records.ts";

export class MigrationNotFound extends MigrationConflict {}
export type MigrationScope = { workspaceId: string; userId: string };
export async function findUpload(
  db: Executor,
  scope: { workspaceId: string; id: string },
) {
  const [upload] = await db
    .select()
    .from(migrationUploads)
    .where(
      and(
        eq(migrationUploads.id, scope.id),
        eq(migrationUploads.workspaceId, scope.workspaceId),
      ),
    );
  if (!upload)
    throw new MigrationNotFound("Upload not found in this workspace.");
  return upload;
}
export async function createUpload(
  db: Database,
  scope: MigrationScope,
  value: z.infer<typeof UploadCreate>,
) {
  await db
    .insert(migrationUploads)
    .values({
      ...value,
      workspaceId: scope.workspaceId,
      createdByUserId: scope.userId,
    })
    .onConflictDoNothing();
  const upload = await findUpload(db, {
    workspaceId: scope.workspaceId,
    id: value.id,
  });
  if (fingerprint(UploadCreate.parse(upload)) !== fingerprint(value))
    throw new MigrationConflict(
      "This upload ID already belongs to another file.",
    );
  return UploadStatus.parse(upload);
}
export function appendUpload(
  db: Database,
  scope: { workspaceId: string; id: string },
  value: z.infer<typeof UploadPart>,
) {
  const bytes = Buffer.from(value.data, "base64");
  if (!bytes.length || bytes.length > 65_536)
    throw new MigrationConflict(
      "Each upload part must contain between 1 byte and 64 KiB.",
    );
  const checksum = createHash("sha256").update(bytes).digest("hex");
  return db.transaction(async (tx) => {
    const where = and(
      eq(migrationUploads.id, scope.id),
      eq(migrationUploads.workspaceId, scope.workspaceId),
    );
    const [upload] = await tx
      .select()
      .from(migrationUploads)
      .where(where)
      .for("update");
    if (!upload)
      throw new MigrationNotFound("Upload not found in this workspace.");
    if (value.part < upload.nextPart) {
      const [previous] = await tx
        .select()
        .from(migrationUploadChunks)
        .where(
          and(
            eq(migrationUploadChunks.workspaceId, scope.workspaceId),
            eq(migrationUploadChunks.uploadId, scope.id),
            eq(migrationUploadChunks.part, value.part),
          ),
        );
      if (previous?.checksum !== checksum)
        throw new MigrationConflict(
          "This upload part was already stored with different contents.",
        );
      return UploadStatus.parse(upload);
    }
    if (
      upload.status !== "uploading" ||
      value.part !== upload.nextPart ||
      upload.bytes + bytes.length > upload.size
    )
      throw new MigrationConflict(
        "Upload parts must arrive in order and match the declared file size.",
      );
    await tx.insert(migrationUploadChunks).values({
      workspaceId: scope.workspaceId,
      uploadId: scope.id,
      part: value.part,
      data: value.data,
      checksum,
    });
    const [updated] = await tx
      .update(migrationUploads)
      .set({
        bytes: upload.bytes + bytes.length,
        nextPart: upload.nextPart + 1,
        updatedAt: new Date(),
      })
      .where(where)
      .returning();
    return UploadStatus.parse(updated);
  });
}
export function sealUpload(
  deps: { db: Database; boss: JobQueue },
  scope: { workspaceId: string; id: string },
  retry = false,
) {
  return deps.db.transaction(async (tx) => {
    const where = and(
      eq(migrationUploads.id, scope.id),
      eq(migrationUploads.workspaceId, scope.workspaceId),
    );
    const [upload] = await tx
      .select()
      .from(migrationUploads)
      .where(where)
      .for("update");
    if (!upload)
      throw new MigrationNotFound("Upload not found in this workspace.");
    const expected = retry ? "failed" : "uploading";
    if (retry && upload.status === "blocked")
      throw new MigrationConflict(
        "This file needs a correction. Choose a corrected export to start a new upload.",
      );
    if (upload.status !== expected) return UploadStatus.parse(upload);
    if (upload.bytes !== upload.size)
      throw new MigrationConflict(
        "Finish uploading the complete file before reading its records.",
      );
    const queueJobId = await deps.boss.send(
      jobs.migrationUpload.name,
      { uploadId: upload.id },
      { db: transactionDb(tx) },
    );
    if (!queueJobId) throw new Error("Could not queue upload inspection");
    const [updated] = await tx
      .update(migrationUploads)
      .set({ status: "queued", error: null, queueJobId, updatedAt: new Date() })
      .where(where)
      .returning();
    return UploadStatus.parse(updated);
  });
}
export async function uploadStatus(
  deps: { db: Database; boss: JobQueue },
  scope: { workspaceId: string; id: string },
) {
  let upload = await findUpload(deps.db, scope);
  if (
    upload.queueJobId &&
    ["queued", "reading", "retrying"].includes(upload.status)
  ) {
    const queued = await deps.boss.getJobById(
      jobs.migrationUpload.name,
      upload.queueJobId,
    );
    if (queued && ["failed", "cancelled"].includes(queued.state)) {
      await deps.db
        .update(migrationUploads)
        .set({
          status: "failed",
          error:
            "File reading stopped. Retry to continue from the saved upload.",
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(migrationUploads.id, upload.id),
            eq(migrationUploads.workspaceId, scope.workspaceId),
            eq(migrationUploads.queueJobId, upload.queueJobId),
          ),
        );
      upload = await findUpload(deps.db, scope);
    }
  }
  return UploadStatus.parse(upload);
}
