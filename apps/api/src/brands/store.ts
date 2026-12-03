import {
  type LogoType,
  logoTypeOf,
  MAX_LOGO_BYTES,
  parseBrandColor,
  textColorOn,
} from "@dop/core";
import { type Database, workspaceBrands } from "@dop/db";
import { z } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";

/** How a company's public sign-up pages look. */
export const BrandJson = z
  .object({
    /** Where the logo is served, relative to this origin; null without one. */
    logoUrl: z.string().nullable(),
    /** `#rrggbb`, for buttons; null to keep ours. */
    color: z.string().nullable(),
    /** Black or white, whichever reads on `color`. */
    textColor: z.enum(["#000000", "#ffffff"]).nullable(),
  })
  .openapi("Brand");

type Brand = z.infer<typeof BrandJson>;

/** A workspace's brand; all null when it has set none. */
export async function findBrand(
  db: Database,
  workspaceId: string,
): Promise<Brand> {
  const [brand] = await db
    .select({
      color: workspaceBrands.color,
      logoType: workspaceBrands.logoType,
      updatedAt: workspaceBrands.updatedAt,
    })
    .from(workspaceBrands)
    .where(eq(workspaceBrands.workspaceId, workspaceId));
  return {
    // The time it changed is in the address, so browsers fetch a new logo.
    logoUrl: brand?.logoType
      ? `/v1/brands/${workspaceId}/logo?v=${brand.updatedAt.getTime()}`
      : null,
    color: brand?.color ?? null,
    textColor: brand?.color ? textColorOn(brand.color) : null,
  };
}

/** The logo's bytes and type, to serve as an image. */
export async function findLogo(db: Database, workspaceId: string) {
  const [brand] = await db
    .select({
      type: workspaceBrands.logoType,
      base64: workspaceBrands.logoBase64,
    })
    .from(workspaceBrands)
    .where(eq(workspaceBrands.workspaceId, workspaceId));
  if (!brand?.type || !brand.base64) return null;
  return { type: brand.type, bytes: decode(brand.base64) };
}

function decode(base64: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

export type BrandChanges = {
  /** A hex colour, or null to go back to ours; absent leaves it alone. */
  color?: string | null | undefined;
  /** The image as base64, or null to remove it; absent leaves it alone. */
  logo?: string | null | undefined;
};

export type BrandWrite =
  | { ok: true; brand: Brand }
  | { ok: false; reason: "invalid_color" | "invalid_logo" | "logo_too_large" };

/** Longest base64 text whose bytes fit the cap. */
const MAX_LOGO_BASE64 = Math.ceil(MAX_LOGO_BYTES / 3) * 4;

/** The logo's columns from what was sent, or why it can't be used. */
function logoColumns(
  logo: string | null,
):
  | { logoType: LogoType | null; logoBase64: string | null }
  | "invalid_logo"
  | "logo_too_large" {
  if (logo === null) return { logoType: null, logoBase64: null };
  if (logo.length > MAX_LOGO_BASE64) return "logo_too_large";
  try {
    // What the file really is, not what the browser called it.
    const logoType = logoTypeOf(decode(logo));
    return logoType ? { logoType, logoBase64: logo } : "invalid_logo";
  } catch {
    return "invalid_logo";
  }
}

export async function saveBrand(
  db: Database,
  input: { workspaceId: string; changes: BrandChanges },
): Promise<BrandWrite> {
  const { workspaceId, changes } = input;
  const color =
    typeof changes.color === "string"
      ? parseBrandColor(changes.color)
      : changes.color;
  if (typeof changes.color === "string" && !color)
    return { ok: false, reason: "invalid_color" };
  const logo = changes.logo === undefined ? null : logoColumns(changes.logo);
  if (typeof logo === "string") return { ok: false, reason: logo };

  const values = { ...(color === undefined ? {} : { color }), ...(logo ?? {}) };
  await db
    .insert(workspaceBrands)
    .values({ workspaceId, ...values })
    .onConflictDoUpdate({
      target: workspaceBrands.workspaceId,
      // Always a change, so the logo's address moves on with it.
      set: { ...values, updatedAt: new Date() },
    });
  return { ok: true, brand: await findBrand(db, workspaceId) };
}
