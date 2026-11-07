const FILE_NAME = /filename="([^"]+)"/;

/** The file name the API gave in Content-Disposition, else `fallback`. */
export function fileNameOf(response: Response, fallback: string): string {
  return (
    FILE_NAME.exec(response.headers.get("content-disposition") ?? "")?.[1] ??
    fallback
  );
}

/** Saves a downloaded file under `name`, as a link the browser follows. */
export function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // Some browsers (Safari) cancel a download whose address goes at once.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
