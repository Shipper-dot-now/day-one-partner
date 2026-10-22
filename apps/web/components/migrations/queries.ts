"use client";
import { ApiError, dataOrThrow, type Schemas } from "@dop/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { columnMappings, type MigrationValues } from "./values";

export async function explain<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    if (error instanceof ApiError && error.problems.length)
      throw new Error(error.problems.join(" "));
    throw error;
  }
}
export const importJobsKey = (workspaceId: string) => [
  "migration-imports",
  workspaceId,
];
export function useMigrationPreview(workspaceId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (values: MigrationValues) => {
      const mapping = columnMappings.parse(JSON.parse(values.mapping || "{}"));
      return explain(
        dataOrThrow(
          api.POST("/v1/workspaces/{workspaceId}/migrations/imports", {
            params: { path: { workspaceId } },
            body: {
              id: crypto.randomUUID(),
              configuration: {
                source: values.source,
                sourceAccount: values.sourceAccount.trim() || "primary",
                programId: values.programId,
                livemode: values.mode === "live",
                cutoverAt: values.cutoverAt,
                mapping,
                customerImportMode: "profiles",
              },
              uploads: {
                ...(values.promoters ? { promoters: values.promoters } : {}),
                ...(values.customers ? { customers: values.customers } : {}),
                ...(values.balances ? { balances: values.balances } : {}),
              },
            },
          }),
        ),
      );
    },
    onSettled: () =>
      client.invalidateQueries({ queryKey: importJobsKey(workspaceId) }),
  });
}
export function useMigrationCommit(workspaceId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (
      item: Pick<Schemas["MigrationImportStatus"], "id" | "fingerprint">,
    ) =>
      explain(
        dataOrThrow(
          api.POST(
            "/v1/workspaces/{workspaceId}/migrations/imports/{importId}/approve",
            {
              params: { path: { workspaceId, importId: item.id } },
              body: { fingerprint: item.fingerprint },
            },
          ),
        ),
      ),
    onSettled: () =>
      client.invalidateQueries({ queryKey: importJobsKey(workspaceId) }),
  });
}
