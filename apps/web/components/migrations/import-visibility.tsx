"use client";
import type { Schemas } from "@dop/api-client";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { Button } from "@/components/ui/button";
import { useImportVisibility } from "./background-queries";

export function ImportVisibility({
  workspaceId,
  item,
}: {
  workspaceId: string;
  item: Schemas["MigrationImportStatus"];
}) {
  const mutation = useImportVisibility(workspaceId);
  if (!["failed", "blocked", "completed"].includes(item.status)) return null;
  const dismissed = Boolean(item.dismissedAt);
  return (
    <div className="space-y-2">
      <FormError error={mutation.error} />
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={mutation.isPending}
        onClick={() => {
          void submitWith(mutation, {
            importId: item.id,
            dismissed: !dismissed,
          });
        }}
      >
        {dismissed ? "Restore import" : "Dismiss import"}
      </Button>
    </div>
  );
}
