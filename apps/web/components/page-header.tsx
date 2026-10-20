import type { ReactNode } from "react";

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 border-b pb-6">
      <div className="space-y-2">
        <h1 className="font-semibold text-3xl tracking-tight">{title}</h1>
        {description && (
          <div className="max-w-2xl text-muted-foreground">{description}</div>
        )}
      </div>
      {actions}
    </div>
  );
}
