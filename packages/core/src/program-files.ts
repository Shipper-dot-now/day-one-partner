/**
 * What a company may share with its affiliates as a file: banners and other
 * images, PDFs (a media kit, a one-pager) and zip archives. SVG is left out,
 * as it can carry script.
 */
export const PROGRAM_FILE_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "application/pdf",
  "application/zip",
] as const;
export type ProgramFileType = (typeof PROGRAM_FILE_TYPES)[number];

/** Small enough to keep in the database and send in one request. */
export const MAX_PROGRAM_FILE_BYTES = 5_000_000;
/** Per program, so the portal stays a list people can read. */
export const MAX_FILES_PER_PROGRAM = 50;
/** Every file of a workspace together. */
export const MAX_WORKSPACE_FILE_BYTES = 100_000_000;

const starts = (bytes: Uint8Array, signature: number[], at = 0) =>
  signature.every((byte, index) => bytes[at + index] === byte);

/**
 * The type a file really is, from its first bytes rather than the name or
 * type the browser sent. Null when it's none we accept.
 */
export function programFileTypeOf(bytes: Uint8Array): ProgramFileType | null {
  if (starts(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "image/png";
  }
  if (starts(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  // RIFF....WEBP
  if (
    starts(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    starts(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return "image/webp";
  }
  // GIF87a or GIF89a
  if (starts(bytes, [0x47, 0x49, 0x46, 0x38])) return "image/gif";
  // %PDF-
  if (starts(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf";
  // PK, then a local file header or an empty archive's end record.
  if (
    starts(bytes, [0x50, 0x4b, 0x03, 0x04]) ||
    starts(bytes, [0x50, 0x4b, 0x05, 0x06])
  ) {
    return "application/zip";
  }
  return null;
}

export const isImageType = (type: string): boolean => type.startsWith("image/");

type Size = { width: number; height: number };

const u16be = (b: Uint8Array, at: number) =>
  ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
const u16le = (b: Uint8Array, at: number) =>
  (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);
const u24le = (b: Uint8Array, at: number) =>
  u16le(b, at) | ((b[at + 2] ?? 0) << 16);
const u32be = (b: Uint8Array, at: number) =>
  ((u16be(b, at) << 16) >>> 0) + u16be(b, at + 2);

/** JPEG: the first start-of-frame marker holds the size. */
function jpegSize(b: Uint8Array): Size | null {
  let at = 2;
  while (at + 9 < b.length) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1] ?? 0;
    // Fill bytes before a marker.
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // SOF0 to SOF15, except DHT (C4), JPG (C8) and DAC (CC).
    const isFrame =
      marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrame) return { height: u16be(b, at + 5), width: u16be(b, at + 7) };
    at += 2 + u16be(b, at + 2);
  }
  return null;
}

/** WebP: lossy (VP8), lossless (VP8L) or extended (VP8X). */
function webpSize(b: Uint8Array): Size | null {
  const chunk = String.fromCharCode(...b.subarray(12, 16));
  if (chunk === "VP8 ") {
    return { width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
  }
  if (chunk === "VP8L") {
    const bits =
      (b[21] ?? 0) |
      ((b[22] ?? 0) << 8) |
      ((b[23] ?? 0) << 16) |
      ((b[24] ?? 0) << 24);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8X") {
    return { width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
  }
  return null;
}

/**
 * An image's width and height in pixels, read from its header; null for
 * other files or when the header can't be read.
 */
export function imageSizeOf(
  bytes: Uint8Array,
  type: ProgramFileType,
): Size | null {
  const size = (() => {
    switch (type) {
      case "image/png":
        return { width: u32be(bytes, 16), height: u32be(bytes, 20) };
      case "image/gif":
        return { width: u16le(bytes, 6), height: u16le(bytes, 8) };
      case "image/jpeg":
        return jpegSize(bytes);
      case "image/webp":
        return webpSize(bytes);
      default:
        return null;
    }
  })();
  if (!size || size.width < 1 || size.height < 1) return null;
  return size;
}

/**
 * A file name safe to put in a link and a download: no folders, no
 * characters that need escaping beyond what a URL encodes, at most 120
 * characters, and never empty.
 */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const cleaned = base
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}._ -]+/gu, "")
    .replace(/\s+/g, " ")
    .replace(/^[. ]+/, "")
    .trim()
    .slice(-120);
  return cleaned || "file";
}

/**
 * The HTML an affiliate pastes on their site to show a banner that links
 * to the company with their referral link.
 */
export function bannerHtml(input: {
  imageUrl: string;
  link: string;
  alt: string;
  width: number | null;
  height: number | null;
}): string {
  const attr = (value: string) =>
    value
      .replaceAll("&", "&amp;")
      .replaceAll('"', "&quot;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  const size =
    input.width && input.height
      ? ` width="${input.width}" height="${input.height}"`
      : "";
  return `<a href="${attr(input.link)}"><img src="${attr(input.imageUrl)}" alt="${attr(input.alt)}"${size}></a>`;
}
