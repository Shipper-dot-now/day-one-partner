"use client";
import { dataOrThrow, type Schemas } from "@dop/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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

export function useCustomerReview(workspaceId: string, customerId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: Schemas["ImportedCustomerReview"]) =>
      explain(
        dataOrThrow(
          api.POST(
            "/v1/workspaces/{workspaceId}/migrations/customers/{customerId}/review",
            { params: { path: { workspaceId, customerId } }, body },
          ),
        ),
      ),
    onSettled: () =>
      client.invalidateQueries({ queryKey: customersKey(workspaceId) }),
  });
}
export function useCustomerActivation(workspaceId: string, customerId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (revision: number) =>
      explain(
        dataOrThrow(
          api.POST(
            "/v1/workspaces/{workspaceId}/migrations/customers/{customerId}/activate",
            {
              params: { path: { workspaceId, customerId } },
              body: { revision },
            },
          ),
        ),
      ),
    onSettled: () =>
      client.invalidateQueries({ queryKey: customersKey(workspaceId) }),
  });
}
