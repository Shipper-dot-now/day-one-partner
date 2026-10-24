import { dataOrThrow, type Schemas } from "@dop/api-client";
import { api } from "@/lib/api";
import type { ExportKind } from "./ai-options";
import { explain } from "./queries";

export type SelectedExport = {
  id: string;
  file: File;
  source: Schemas["MigrationInput"]["source"];
  kind: ExportKind;
};
type Transfer = {
  workspaceId: string;
  selected: SelectedExport;
  signal: AbortSignal;
  onProgress: (status: Schemas["MigrationUploadStatus"]) => void;
};
export async function uploadExport(options: Transfer) {
  const { selected, workspaceId, signal } = options;
  const params = { path: { workspaceId, uploadId: selected.id } };
  let status = await explain(
    dataOrThrow(
      api.POST("/v1/workspaces/{workspaceId}/migrations/uploads", {
        params: { path: { workspaceId } },
        signal,
        body: {
          id: selected.id,
          source: selected.source,
          kind: selected.kind,
          filename: selected.file.name,
          size: selected.file.size,
          format: selected.file.name.toLowerCase().endsWith(".json")
            ? "json"
            : "csv",
        },
      }),
    ),
  );
  options.onProgress(status);
  while (status.status === "uploading" && status.bytes < selected.file.size) {
    signal.throwIfAborted();
    const bytes = new Uint8Array(
      await selected.file
        .slice(status.bytes, status.bytes + 65_536)
        .arrayBuffer(),
    );
    status = await explain(
      dataOrThrow(
        api.POST(
          "/v1/workspaces/{workspaceId}/migrations/uploads/{uploadId}/parts",
          {
            params,
            signal,
            body: { part: status.nextPart, data: encodePart(bytes) },
          },
        ),
      ),
    );
    options.onProgress(status);
  }
  if (status.status === "uploading")
    status = await explain(
      dataOrThrow(
        api.POST(
          "/v1/workspaces/{workspaceId}/migrations/uploads/{uploadId}/complete",
          { params, signal },
        ),
      ),
    );
  if (status.status === "failed")
    status = await explain(
      dataOrThrow(
        api.POST(
          "/v1/workspaces/{workspaceId}/migrations/uploads/{uploadId}/retry",
          { params, signal },
        ),
      ),
    );
  options.onProgress(status);
  return waitForInspection(options, status);
}
async function waitForInspection(
  options: Transfer,
  current: Schemas["MigrationUploadStatus"],
) {
  let status = current;
  while (status.status !== "ready") {
    options.signal.throwIfAborted();
    if (["failed", "blocked"].includes(status.status))
      throw new Error(
        status.error ??
          "Could not read this file. Clear it and choose another export.",
      );
    await pause(options.signal);
    status = await explain(
      dataOrThrow(
        api.GET("/v1/workspaces/{workspaceId}/migrations/uploads/{uploadId}", {
          params: {
            path: {
              workspaceId: options.workspaceId,
              uploadId: options.selected.id,
            },
          },
          signal: options.signal,
        }),
      ),
    );
    options.onProgress(status);
  }
  return status;
}
function encodePart(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function pause(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    function finish() {
      signal.removeEventListener("abort", stop);
      resolve();
    }
    function stop() {
      clearTimeout(timer);
      reject(new DOMException("Upload cancelled", "AbortError"));
    }
    const timer = setTimeout(finish, 1000);
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
  });
}
