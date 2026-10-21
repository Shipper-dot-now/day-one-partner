import { type Database, migrationUploadChunks } from "@dop/db";
import { and, asc, eq, gt } from "drizzle-orm";
import { UploadReadError } from "./upload-errors.ts";

export async function* readUploadChunks(
  db: Database,
  scope: { workspaceId: string; uploadId: string; signal: AbortSignal },
) {
  let lastPart = -1;
  for (;;) {
    scope.signal.throwIfAborted();
    const chunks = await db
      .select()
      .from(migrationUploadChunks)
      .where(
        and(
          eq(migrationUploadChunks.workspaceId, scope.workspaceId),
          eq(migrationUploadChunks.uploadId, scope.uploadId),
          gt(migrationUploadChunks.part, lastPart),
        ),
      )
      .orderBy(asc(migrationUploadChunks.part))
      .limit(16)
      .catch(() => {
        throw new UploadReadError("Could not read stored upload chunks");
      });
    if (!chunks.length) return;
    for (const chunk of chunks) {
      scope.signal.throwIfAborted();
      lastPart = chunk.part;
      yield Buffer.from(chunk.data, "base64");
    }
  }
}
