"use client";

import { dataOrThrow } from "@dop/api-client";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { fileNameOf, saveFile } from "@/lib/download-file";

export type ExportKind = "affiliates" | "commissions" | "customers";

type ExportInput = { workspaceId: string; programId?: string | undefined };

function request(kind: ExportKind, { workspaceId, programId }: ExportInput) {
  const params = {
    path: { workspaceId },
    query: programId ? { programId } : {},
  };
  switch (kind) {
    case "affiliates":
      return api.GET("/v1/workspaces/{workspaceId}/exports/affiliates.csv", {
        params,
        parseAs: "blob",
      });
    case "commissions":
      return api.GET("/v1/workspaces/{workspaceId}/exports/commissions.csv", {
        params,
        parseAs: "blob",
      });
    case "customers":
      return api.GET("/v1/workspaces/{workspaceId}/exports/customers.csv", {
        params,
        parseAs: "blob",
      });
  }
}

/** Downloads one export as the API names it. */
export function useExport(kind: ExportKind) {
  return useMutation({
    mutationFn: async (input: ExportInput) => {
      const call = request(kind, input);
      const blob = await dataOrThrow(call);
      const { response } = await call;
      saveFile(blob, fileNameOf(response, `${kind}.csv`));
    },
    onError: () => toast.error("Couldn't download the export. Try again."),
  });
}
