import { cn } from "@/lib/utils";

/** The product mark: a sun rising over the horizon, for "day one". */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      aria-hidden
      className={cn("size-8 shrink-0", className)}
    >
      <rect width="32" height="32" rx="8" className="fill-primary" />
      <path d="M8.5 21a7.5 7.5 0 0 1 15 0Z" className="fill-sun" />
      <rect
        x="6"
        y="22.5"
        width="20"
        height="2"
        rx="1"
        className="fill-primary-foreground"
      />
    </svg>
  );
}

export function Brand({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "flex items-center gap-2.5 font-semibold tracking-tight",
        className,
      )}
    >
      <BrandMark />
      Day One Partner
    </span>
  );
}
