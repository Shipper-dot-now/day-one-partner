"use client";

import { dataOrThrow } from "@dop/api-client";
import type { ReportDimension } from "@dop/core";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { fileNameOf, saveFile } from "@/lib/download-file";

export type ReportFilters = {
  from: string;
  to: string;
  by: ReportDimension;
  programId?: string | undefined;
};

/** Days are counted in the viewer's own time zone. */
export function viewerTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

function queryOf(filters: ReportFilters) {
  const { programId, ...rest } = filters;
  return { ...rest, tz: viewerTimeZone(), ...(programId ? { programId } : {}) };
}

/** The report for the filters; nothing is asked for while `enabled` is false. */
export function useReport(
  workspaceId: string,
  filters: ReportFilters,
  enabled: boolean,
) {
  const query = queryOf(filters);
  return useQuery({
    enabled,
    queryKey: ["report", workspaceId, query],
    queryFn: ({ signal }) =>
      dataOrThrow(
        api.GET("/v1/workspaces/{workspaceId}/reports", {
          params: { path: { workspaceId }, query: { ...query, limit: 100 } },
          signal,
        }),
      ),
    // Keep the old table up while another range or breakdown loads.
    placeholderData: keepPreviousData,
  });
}

/** Downloads every row of the report as the API names the file. */
export function useReportCsv() {
  return useMutation({
    mutationFn: async (input: {
      workspaceId: string;
      filters: ReportFilters;
    }) => {
      const call = api.GET("/v1/workspaces/{workspaceId}/reports.csv", {
        params: {
          path: { workspaceId: input.workspaceId },
          query: queryOf(input.filters),
        },
        parseAs: "blob",
      });
      const blob = await dataOrThrow(call);
      const { response } = await call;
      saveFile(blob, fileNameOf(response, "report.csv"));
    },
    onError: () => toast.error("Couldn't download the report. Try again."),
  });
}
