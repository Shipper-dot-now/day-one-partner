import {
  isImageType,
  MAX_PROGRAM_FILE_BYTES,
  PROGRAM_FILE_TYPES,
} from "@dop/core";

const KINDS: Record<string, string> = {
  "image/png": "PNG",
  "image/jpeg": "JPG",
  "image/webp": "WebP",
  "image/gif": "GIF",
  "application/pdf": "PDF",
  "application/zip": "ZIP",
};

/** "12 KB", "1.4 MB": what people see on their own computer. */
export function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
  return `${(bytes / 1_000_000).toFixed(1).replace(/\.0$/, "")} MB`;
}

/** "728 × 90 · PNG · 12 KB", or "PDF · 1.4 MB" for a file without a size. */
export function describeFile(file: {
  type: string;
  size: number;
  width: number | null;
  height: number | null;
}): string {
  const parts = [
    file.width && file.height ? `${file.width} × ${file.height}` : null,
    KINDS[file.type] ?? "File",
    formatBytes(file.size),
  ];
  return parts.filter((part) => part !== null).join(" · ");
}

/** For the file picker; the API checks what each file really is. */
export const ACCEPTED = [...PROGRAM_FILE_TYPES, ".zip"].join(",");

/** Why a chosen file won't be sent, before uploading it; null if it's fine. */
export function refusalOf(file: { name: string; size: number }): string | null {
  if (file.size > MAX_PROGRAM_FILE_BYTES) {
    return `${file.name} is over 5 MB. Make it smaller, or split it.`;
  }
  if (file.size === 0) return `${file.name} is empty.`;
  return null;
}

/** A full address for a file, so banner code works on another site. */
export function absoluteUrl(url: string, origin: string): string {
  return new URL(url, origin).toString();
}

export { isImageType };
