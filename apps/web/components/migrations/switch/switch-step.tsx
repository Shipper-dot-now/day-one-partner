import { cn } from "cn";
import type { ReactNode } from "react";

export function Step({
  n,
  done,
  title,
  children,
}: {
  n: number;
  done: boolean;
  title: string;
  children: ReactNode;
}) {
  return (
    <li className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-3 rounded-xl border bg-card p-4">
      <span
        className={cn(
          "grid size-7 place-items-center rounded-full text-sm font-semibold",
          done ? "bg-primary text-primary-foreground" : "bg-muted",
        )}
      >
        {n}
      </span>
      <div className="text-sm text-muted-foreground">
        <h3 className="mb-0.5 text-[15px] font-semibold text-foreground">
          {title}
        </h3>
        {children}
      </div>
    </li>
  );
}
