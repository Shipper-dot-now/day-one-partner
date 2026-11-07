"use client";

import { DownloadIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { type ExportKind, useExport } from "./queries";

/** "Export CSV": the whole list as a file, in the current Stripe mode. */
export function ExportButton({
  workspaceId,
  kind,
  programId,
  label = "Export CSV",
}: {
  workspaceId: string;
  kind: ExportKind;
  programId?: string;
  label?: string;
}) {
  const download = useExport(kind);
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={download.isPending}
      onClick={() => download.mutate({ workspaceId, programId })}
    >
      <DownloadIcon />
      {download.isPending ? "Exporting…" : label}
    </Button>
  );
}
