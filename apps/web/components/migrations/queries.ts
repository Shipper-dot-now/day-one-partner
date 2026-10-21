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
export function useMigrationPreview(workspaceId: string) {
  return useMutation({
    mutationFn: async (values: MigrationValues) => {
      const mappings = columnMappings.parse(JSON.parse(values.mapping));
      const exports = await Promise.all(
        (["promoters", "customers", "balances"] as const).map((kind) => {
          if (!values[kind].trim())
            return { promoters: [], customers: [], balances: [] };
          return explain(
            dataOrThrow(
              api.POST("/v1/workspaces/{workspaceId}/migrations/normalize", {
                params: { path: { workspaceId } },
                body: {
                  source: values.source,
                  kind,
                  content: values[kind],
                  format: values[kind].trim().startsWith("[") ? "json" : "csv",
                  mapping: mappings[kind] ?? {},
                },
              }),
            ),
          );
        }),
      );
      const data: Schemas["MigrationInput"] = {
        source: values.source,
        sourceAccount: values.sourceAccount.trim() || "primary",
        programId: values.programId,
        livemode: values.mode === "live",
        cutoverAt: values.cutoverAt,
        promoters: exports.flatMap((row) => row.promoters),
        customers: exports.flatMap((row) => row.customers),
        balances: exports.flatMap((row) => row.balances),
      };
      const summary = await explain(
        dataOrThrow(
          api.POST("/v1/workspaces/{workspaceId}/migrations", {
            params: { path: { workspaceId } },
            body: { data, preview: true },
          }),
        ),
      );
      return { data, summary, snapshot: JSON.stringify(values) };
    },
  });
}
export function useMigrationCommit(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (plan: {
      data: Schemas["MigrationInput"];
      summary: Schemas["MigrationSummary"];
    }) =>
      explain(
        dataOrThrow(
          api.POST("/v1/workspaces/{workspaceId}/migrations", {
            params: { path: { workspaceId } },
            body: {
              data: plan.data,
              preview: false,
              fingerprint: plan.summary.fingerprint,
            },
          }),
        ),
      ),
    onSuccess: () => queryClient.invalidateQueries(),
  });
}
