import { cn } from "cn";
import type { RefObject } from "react";

/** The next 12 calendar months, from next month: "Nov '26". */
function nextMonths() {
  const first = new Date();
  first.setDate(1);
  return Array.from({ length: 12 }, (_, i) => {
    const month = new Date(first);
    month.setMonth(first.getMonth() + 1 + i);
    const name = month.toLocaleString("en-US", { month: "short" });
    return `${name} '${String(month.getFullYear()).slice(2)}`;
  });
}

/**
 * A wall calendar of the old platform's next 12 charges. Each one gets a red
 * X as its money comes back.
 */
export function KillList({
  sourceName,
  price,
  crossed,
  tiles,
}: {
  sourceName: string;
  price: string;
  crossed: number;
  tiles: RefObject<(HTMLLIElement | null)[]>;
}) {
  return (
    <div className="space-y-2">
      <span className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
        Your next 12 {sourceName} charges, crossed off
      </span>
      <ol className="grid grid-cols-4 gap-1.5" aria-hidden="true">
        {nextMonths().map((label, i) => {
          const done = i < crossed;
          return (
            <li
              key={label}
              ref={(element) => {
                tiles.current[i] = element;
              }}
              className={cn(
                "relative flex h-13 flex-col justify-center rounded-md border px-2.5 text-xs transition-colors",
                done ? "bg-muted" : "bg-card",
              )}
            >
              <span className="font-medium">{label}</span>
              <b
                className={cn(
                  "font-medium tabular-nums text-muted-foreground",
                  done && "line-through",
                )}
              >
                {price}
              </b>
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="absolute inset-1.5 size-[calc(100%-0.75rem)] overflow-visible"
              >
                <title>Crossed off</title>
                {["M14 18 L86 84", "M86 16 L16 86"].map((path, stroke) => (
                  <path
                    key={path}
                    d={path}
                    pathLength={1}
                    className="fill-none stroke-destructive"
                    strokeWidth={7}
                    strokeLinecap="round"
                    style={{
                      strokeDasharray: 1,
                      strokeDashoffset: done ? 0 : 1,
                      transition: "stroke-dashoffset 140ms ease-out",
                      transitionDelay: `${stroke * 100}ms`,
                    }}
                  />
                ))}
              </svg>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
