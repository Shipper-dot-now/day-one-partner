"use client";
import { dataOrThrow } from "@dop/api-client";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { explain } from "./queries";

export const customersKey = (workspaceId: string) => [
  "migration-customers",
  workspaceId,
];
export function useImportedCustomers(workspaceId: string, cursor?: string) {
  return useQuery({
    queryKey: [...customersKey(workspaceId), cursor],
    queryFn: () =>
      explain(
        dataOrThrow(
          api.GET("/v1/workspaces/{workspaceId}/migrations/customers", {
            params: { path: { workspaceId }, query: cursor ? { cursor } : {} },
          }),
        ),
      ),
    refetchInterval: (query) =>
      query.state.data?.counts.queued ? 2000 : false,
  });
}
