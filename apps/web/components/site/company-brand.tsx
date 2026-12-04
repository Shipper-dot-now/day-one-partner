import type { Schemas } from "@dop/api-client";
import type { CSSProperties, ReactNode } from "react";

type Brand = Schemas["Brand"];

/**
 * Gives everything inside it the company's colour for buttons, in place
 * of ours; nothing changes when the company has set none.
 */
export function BrandColors({
  brand,
  className,
  children,
}: {
  brand: Brand;
  className?: string;
  children: ReactNode;
}) {
  const style =
    brand.color && brand.textColor
      ? ({
          "--primary": brand.color,
          "--primary-foreground": brand.textColor,
        } as CSSProperties)
      : undefined;
  return (
    <div className={className} style={style}>
      {children}
    </div>
  );
}

/** The company's logo, or its name where it has uploaded none. */
export function CompanyMark({ name, brand }: { name: string; brand: Brand }) {
  if (!brand.logoUrl) {
    return <p className="font-semibold text-2xl tracking-tight">{name}</p>;
  }
  return (
    // biome-ignore lint/performance/noImgElement: a company's own image, served by our API at any size.
    <img
      src={brand.logoUrl}
      alt={name}
      className="max-h-12 max-w-56 object-contain"
    />
  );
}
