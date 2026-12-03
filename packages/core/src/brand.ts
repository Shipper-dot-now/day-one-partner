/** The image types a company's logo may be; SVG is left out, as it can carry script. */
export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type LogoType = (typeof LOGO_TYPES)[number];

/** Small enough to keep in the database and send with a page. */
export const MAX_LOGO_BYTES = 200_000;

const starts = (bytes: Uint8Array, signature: number[], at = 0) =>
  signature.every((byte, index) => bytes[at + index] === byte);

/**
 * The image type a file really is, from its first bytes rather than the
 * name or type the browser sent. Null when it's none we accept.
 */
export function logoTypeOf(bytes: Uint8Array): LogoType | null {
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
  return null;
}

/** A brand colour as `#rrggbb`, lowercase, from `#RGB` or `#RRGGBB`; null if neither. */
export function parseBrandColor(input: string): string | null {
  const hex = input.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(hex)) return hex;
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(hex);
  if (!short) return null;
  const [, r, g, b] = short;
  return `#${r}${r}${g}${g}${b}${b}`;
}

/** One sRGB channel (0–255) as linear light, for luminance. */
function linear(channel: number): number {
  const value = channel / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

/**
 * Black or white, whichever reads better as text on a `#rrggbb` colour
 * (the higher WCAG contrast).
 */
export function textColorOn(color: string): "#000000" | "#ffffff" {
  const [r, g, b] = [1, 3, 5].map((at) =>
    linear(Number.parseInt(color.slice(at, at + 2), 16)),
  );
  const luminance = 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
  // Contrast with white is 1.05/(L+0.05); with black, (L+0.05)/0.05.
  return 1.05 / (luminance + 0.05) >= (luminance + 0.05) / 0.05
    ? "#ffffff"
    : "#000000";
}
