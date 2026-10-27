"use client";
import { dataOrThrow, type Schemas } from "@dop/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { api } from "@/lib/api";
import { customersKey } from "./customer-queries";
import { explain, importJobsKey } from "./queries";

export function migrationInProgress(item: Schemas["MigrationImportStatus"]) {
  return ["queued", "validating", "importing", "retrying"].includes(
    item.status,
  );
}
export function useMigrationJobs(
  workspaceId: string,
  includeDismissed = false,
) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: [...importJobsKey(workspaceId), includeDismissed],
    queryFn: () =>
      explain(
        dataOrThrow(
          api.GET("/v1/workspaces/{workspaceId}/migrations/imports", {
            params: {
              path: { workspaceId },
              query: { includeDismissed: includeDismissed ? "true" : "false" },
            },
          }),
        ),
      ),
    refetchInterval: (current) =>
      current.state.data?.imports.some(migrationInProgress) ? 1000 : false,
  });
  const saved = query.data?.imports
    .filter(
      (item) =>
        item.committedRecords > 0 &&
        ["completed", "failed", "blocked"].includes(item.status),
    )
    .map((item) => `${item.id}:${item.status}:${item.committedRecords}`)
    .join("|");
  useEffect(() => {
    if (saved) {
      void client.invalidateQueries({
        queryKey: ["migration-history", workspaceId],
      });
      void client.invalidateQueries({ queryKey: customersKey(workspaceId) });
    }
  }, [client, saved, workspaceId]);
  return query;
}
export function useImportVisibility(workspaceId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { importId: string; dismissed: boolean }) =>
      explain(
        dataOrThrow(
          api.POST(
            "/v1/workspaces/{workspaceId}/migrations/imports/{importId}/dismiss",
            {
              params: { path: { workspaceId, importId: input.importId } },
              body: { dismissed: input.dismissed },
            },
          ),
        ),
      ),
    onSettled: () =>
      client.invalidateQueries({ queryKey: importJobsKey(workspaceId) }),
  });
}
export function useMigrationRetry(workspaceId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (importId: string) =>
      explain(
        dataOrThrow(
          api.POST(
            "/v1/workspaces/{workspaceId}/migrations/imports/{importId}/retry",
            { params: { path: { workspaceId, importId } } },
          ),
        ),
      ),
    onSettled: () =>
      client.invalidateQueries({ queryKey: importJobsKey(workspaceId) }),
  });
}
